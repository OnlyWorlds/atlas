/**
 * ZoneOverlay — manages zone polygon/polyline rendering on a Leaflet map.
 *
 * Separate from Leaflet2DManager (pin-focused) to keep concerns clean. The
 * overlay reads zone definitions from the caller and renders them to a
 * dedicated LayerGroup on the supplied map. By default zone shapes sit in
 * Leaflet's `overlayPane` (z-index 400) — below the markerPane (z-index 600)
 * — so they render BELOW pins automatically without manual z-order work.
 *
 * For LINE zones an invisible "hit-overlay" polyline (20px stroke, opacity 0)
 * accompanies the visible 2px line so click target is comfortable. Polygons
 * use Leaflet's native fill click — no hit-overlay needed.
 *
 * Coords on input are storage-space (bottom-left origin, y grows UP, the
 * schema's) — the same coord space as Marker.x / Marker.y. Conversion to Leaflet LatLng
 * happens inside the overlay.
 */

import L from 'leaflet';
import { storageToLeaflet } from './CoordinateUtils';
import { poleOfInaccessibility, pointInPolygon, polygonArea, clipLineToLand, landSpansAlong, type Point } from './ZoneGeometry';
import { escapeText, hexColourOr } from '../../core/dom-utils';
import { lastWasFinger } from '../../core/last-pointer';
import { inkPoints, inkMinSegment, inkPatternId, type InkTreatment, type InkPattern, type WoodInk } from '../../core/map-ink';
import { weaveWoods } from './zone-woods';
// view-only-ok: its updateZone is the overlay's own redraw, not a store write (conv. 149).

export const DEFAULT_COLOR = '#22d3ee';
const DEFAULT_OPACITY = 0.4;
const SELECTED_WEIGHT = 3;
const UNSELECTED_WEIGHT = 2;
const LINE_HIT_WEIGHT = 20;

// Lazy-init shared SVG renderer for zone shapes. Stored per-map at module
// level because each Leaflet map needs its own renderer instance, but
// within a single map all zones share. Map keyed by the L.Map instance.
//
// Exported so zone-edit-mode's segment overlays can use the SAME renderer —
// putting them in the same SVG element as the polygon, which makes
// bringToFront() actually reorder them above the polygon (Titus's smoke
// test — "hover cuts off as soon as mouse ENTERS the zone").
const svgRendererByMap = new WeakMap<L.Map, L.Renderer>();
export function getZoneSvgRendererForMap(map: L.Map): L.Renderer {
  let r = svgRendererByMap.get(map);
  if (!r) {
    r = L.svg({ pane: 'overlayPane' });
    svgRendererByMap.set(map, r);
  }
  return r;
}

export interface ZoneShape {
  id: string;
  mode: 'polygon' | 'line';
  points: Point[];          // storage-space coords
  color?: string;           // hex, defaults to DEFAULT_COLOR
  opacity?: number;         // 0..1, defaults to DEFAULT_OPACITY
  labelText?: string;       // optional label rendered at centroid / line midpoint
  /**
   * When true, the label exists in the DOM but starts hidden; mouseover on
   * the zone outline (or hit-overlay for lines) fades it in, mouseout fades
   * it out. When false/undefined, label visibility follows the zone's normal
   * visible state (always visible when zone visible). With this,
   * 'hover' zone_labels mode now actually does something.
   */
  labelHoverOnly?: boolean;
  /**
   * When true, the label sits just BELOW the zone (its bottom edge, centred)
   * rather than over the centroid — the default (Titus): a centred
   * label sits on top of the fill and markers and gets blocked. `'center'`
   * keeps the old behaviour.
   */
  labelBelow?: boolean;
  /** Stroke width at rest (world style rule); selected/hovered add one. */
  weight?: number;
  /** Stroke pattern (world style rule); edit mode's dash overrides. */
  dash?: 'solid' | 'dashed' | 'dotted';
  /**
   * The kind's treatment on a styled map (`core/map-ink.ts`): it wins
   * over colour, opacity, weight and dash. Its ink exists only on screen;
   * the stored points are drawn plain while the zone is being edited.
   */
  ink?: InkTreatment;
}

interface ZoneEntry {
  // L.Polygon extends L.Polyline at runtime, but @types/leaflet parameterizes
  // them differently on the GeoJSON geometry generic. We widen to L.Path
  // (the common ancestor with setStyle) for type-checking; both polygon and
  // polyline subclass it.
  visibleLayer: L.Path;
  hitLayer?: L.Polyline;    // invisible polyline for line hit-testing
  labelMarker?: L.Marker;
  /**
   * Vertex dots rendered when the zone is selected (DESIGN_ZONES.md §4.3).
   * Read-only here — they become drag handles in edit mode via a separate
   * module (`zone-edit-mode.ts`) which TEMPORARILY hides these dots while
   * its own draggable handles render in their place at the same coords.
   *
   * Implementation: L.Marker + DivIcon (HTML in markerPane), NOT L.CircleMarker
   * (SVG in overlayPane). Using the same primitive as edit-mode handles
   * ensures consistent sub-pixel rendering — circleMarker vs divIcon in
   * different panes was visually misaligned in a smoke test.
   */
  vertexDots: L.Marker[];
  /**
   * When true, the vertex dots are suppressed by the edit module — its own
   * draggable handles take over at the same coords. Polygon outline + glow
   * remain visible (selection is unchanged). Default false.
   */
  vertexDotsSuppressed: boolean;
  /**
   * Mirrors the editing state for THIS zone. Set by `setZoneEditing` from
   * zone-edit-mode on enter/exit. When true, applyStyle renders the outline
   * dashed (parity with create-mode preview, ZC6).
   */
  editing: boolean;
  /**
   * When the user is hovering this zone's outline (or its hit-overlay for
   * line zones). Toggled by mouseover/out handlers wired in buildEntry.
   * Used by applyStyle to fade hover-only labels in/out.
   */
  hovered: boolean;
  shape: ZoneShape;
  selected: boolean;
  visible: boolean;
  /** Shore bands under an inked landmass, non-interactive. */
  underLayers: L.Path[];
  /** An inked line's name along it: an SVG text on the hit layer's path. */
  labelAlong?: SVGTextElement;
  /** Its outline's innermost point, as last worked out, and the points it was worked out from. */
  innermost?: { of: Point[]; at: Point };
  /** A wood: how many woods it lies in, one in the other. */
  step?: number;
}

/** Strokes round many outlines at once (`strokesOf`). */
interface Strokes { outlines: L.Path & { setLatLngs(l: L.LatLng[][] | L.LatLng[][][]): unknown }; uses: SVGElement[] }

const isWoodEntry = (e: ZoneEntry): boolean => Boolean(e.shape.ink?.wood);
/** A wood somebody gave an opacity of its own; never quite gone, as any area keeps its line. */
const isFaint = (e: ZoneEntry): boolean => isWoodEntry(e) && (e.shape.opacity ?? 1) < 1;
const FAINTEST = 0.15;
const bedOf = (e: ZoneEntry): InkTreatment['bed'] => e.shape.ink?.bed;
/** A wood in a wood is a step darker, however deep it lies. */
const woodLook = (wood: WoodInk, step = 0): WoodInk['steps'][number] => wood.steps[Math.min(step, wood.steps.length - 1)];

let overlaySeq = 0;

type ZoneClickHandler = (zoneId: string, event: L.LeafletMouseEvent) => void;
type ZoneContextHandler = (zoneId: string, event: L.LeafletMouseEvent) => void;
type ZoneDblClickHandler = (zoneId: string, event: L.LeafletMouseEvent) => void;

export class ZoneOverlay {
  private layerGroup: L.LayerGroup;
  private entries = new Map<string, ZoneEntry>();
  private layerVisible = true;
  private onClick?: ZoneClickHandler;
  private onContext?: ZoneContextHandler;
  private onDblClick?: ZoneDblClickHandler;
  /**
   * When this reads true, a click on a zone falls THROUGH to the map instead
   * of selecting the zone. Set to "is pin placement armed?" so a user placing
   * a pin over a zone lands the pin there rather than selecting the region —
   * the zone otherwise `stopPropagation`s the click and the map never sees it.
   * (Surfaced by the tour's pin-over-swamps beat, but correct app-wide.)
   */
  private clickFallsThrough?: () => boolean;

  /** Unique per overlay: a zone can sit on two mounted map tabs, and an id must name one path. */
  private readonly seq = ++overlaySeq;

  constructor(
    private map: L.Map,
    private canvasHeight: number,
  ) {
    this.layerGroup = L.layerGroup().addTo(this.map);
    this.map.on('zoomend', this.reinkOnZoom);
  }

  /** The ink's detail follows the zoom (about ten screen pixels a piece). */
  private reinkOnZoom = (): void => {
    const regions = this.inkRegions();
    for (const entry of this.entries.values()) {
      const ink = entry.shape.ink;
      if (ink && (ink.rough > 0 || ink.clipToLand) && !entry.editing) this.setDrawnPoints(entry, regions);
    }
  };

  /** The points the visible path draws, in storage units: the ink on a styled map, the stored points otherwise and while editing. */
  private drawnPoints(shape: ZoneShape, editing: boolean): Point[] {
    const ink = shape.ink;
    return ink && ink.rough > 0 && !editing
      ? inkPoints(shape.points, inkMinSegment(this.map.getZoom()), ink.rough, shape.mode === 'polygon')
      : shape.points;
  }

  /** The land and water a river is clipped by: each region zone's outline as drawn now. */
  private inkRegions(): { land: Point[][]; water: Point[][] } {
    const zoom = this.map.getZoom();
    const from: Array<{ shape: ZoneShape; editing: boolean }> = [];
    for (const e of this.entries.values()) {
      if (e.shape.mode === 'polygon' && e.shape.ink?.region) from.push({ shape: e.shape, editing: e.editing });
    }
    // Kept while the zoom and every region's shape are the same objects: the
    // same ring arrays let the geometry reuse its edge index (a clip
    // per river per pass re-inked every coast).
    const c = this.regionCache;
    if (c && c.zoom === zoom && c.from.length === from.length
      && c.from.every((f, i) => f.shape === from[i].shape && f.editing === from[i].editing)) return c.regions;
    const land: Point[][] = [];
    const water: Point[][] = [];
    for (const f of from) (f.shape.ink!.region === 'land' ? land : water).push(this.drawnPoints(f.shape, f.editing));
    this.regionCache = { zoom, from, regions: { land, water } };
    return this.regionCache.regions;
  }

  private regionCache?: {
    zoom: number;
    from: Array<{ shape: ZoneShape; editing: boolean }>;
    regions: { land: Point[][]; water: Point[][] };
  };

  private drawnLatLngs(shape: ZoneShape, editing: boolean, regions?: { land: Point[][]; water: Point[][] }): L.LatLng[] | L.LatLng[][] {
    const pts = this.drawnPoints(shape, editing);
    const toLL = (p: Point): L.LatLng => storageToLeaflet(p, this.canvasHeight);
    if (shape.ink?.clipToLand && shape.mode === 'line' && !editing) {
      const r = regions ?? this.inkRegions();
      const parts = clipLineToLand(pts, r.land, r.water);
      // A line with no land under it at all is drawn whole: the clip assumes it meets land.
      if (parts.length > 0) return parts.map(part => part.map(toLL));
    }
    return pts.map(toLL);
  }

  /** The hit layer's points: stored, and left to right when a name runs along them (never upside down). */
  private hitLatLngs(shape: ZoneShape): L.LatLng[] {
    return this.readingPoints(shape).map(p => storageToLeaflet(p, this.canvasHeight));
  }

  private readingPoints(shape: ZoneShape): Point[] {
    const pts = shape.points;
    return shape.ink?.labelAlong && pts.length > 1 && pts[0].x > pts[pts.length - 1].x ? pts.slice().reverse() : pts;
  }

  private setDrawnPoints(entry: ZoneEntry, regions?: { land: Point[][]; water: Point[][] }): void {
    const latLngs = this.drawnLatLngs(entry.shape, entry.editing, regions);
    for (const layer of [entry.visibleLayer, ...entry.underLayers]) {
      (layer as L.Path & { setLatLngs?: (l: L.LatLng[] | L.LatLng[][]) => void }).setLatLngs?.(latLngs);
    }
    this.outlineMoved(entry);
  }

  private outlineMoved(entry: ZoneEntry): void {
    if (entry.shape.ink?.island) this.shoresMoved();
    if (isWoodEntry(entry) || bedOf(entry) || (this.hems.size > 0 && entry.shape.mode === 'polygon')) this.woodsMoved();
  }

  /**
   * Paint order on a styled map: seas, then land and its shore, then
   * the areas on it, then the lines; names along lines on top. Zones without
   * a kind sit between the areas and the lines.
   */
  applyInkOrder(plainLayer: number): void {
    const ordered = Array.from(this.entries.values())
      .sort((a, b) => (a.shape.ink?.layer ?? plainLayer) - (b.shape.ink?.layer ?? plainLayer));
    this.bringInOrder(ordered);
    this.inkOrdered = true;
    this.base = [];
    this.stacked = [];
    for (const e of ordered) {
      if (e.labelAlong?.parentNode) e.labelAlong.parentNode.appendChild(e.labelAlong);
    }
    // Every region is in place now: the rivers end at the coast they meet.
    const regions = this.inkRegions();
    for (const e of ordered) {
      if (e.shape.ink?.clipToLand && !e.editing) this.setDrawnPoints(e, regions);
    }
  }

  /**
   * On a plain map: the woods, the tracks and what lies over them (`layWoods`), and, back from a style, the sea or the
   * last of these, the zones in the order a plain load draws them (only the rebuilt kinds came to the top, so a
   * map-wide sea took the clicks meant for the kingdom on it). A no-op on a map that never had any of them.
   */
  applyPlainOrder(ids: string[]): void {
    const all = this.entriesOf(ids);
    const laid = all.some(e => isWoodEntry(e) || bedOf(e));
    if (!this.inkOrdered && !laid) return;
    this.inkOrdered = laid;
    this.stack(all);
  }

  private inkOrdered = false;
  private entriesOf(ids: string[]): ZoneEntry[] {
    return ids.map(id => this.entries.get(id)).filter((e): e is ZoneEntry => Boolean(e));
  }

  /**
   * Paint order on a map that wears the sea (DESIGN_MAPS.md §3.11): the shores of all the islands lowest (`drawShores`),
   * then the land and the `waters` in it, the larger first, so a lake on an island stays to be seen, and an
   * islet on the lake; then, in their plain order, the other areas with a colour of their own and the lines. The woods
   * are laid among them (`layWoods`).
   */
  applySeaOrder(ids: string[], waters: ReadonlySet<string>): void {
    const all = this.entriesOf(ids);
    const size = new Map(all.filter(e => e.shape.ink?.island || waters.has(e.shape.id)).map(e => [e, polygonArea(e.shape.points)]));
    this.inkOrdered = true;
    this.stack([...[...size.keys()].sort((a, b) => size.get(b)! - size.get(a)!), ...all.filter(e => !size.has(e))]);
    // With the land, not after it: the browser then lays out one drawing, not two.
    if (this.shoresOwed) this.drawShores();
  }

  /** The order asked for last, without the woods. */
  private base: ZoneEntry[] = [];
  /** What was brought into its order last, lowest first. */
  private stacked: Array<ZoneEntry | Strokes> = [];

  /** The zones in this order, the woods laid among them. Moves nothing while all is as it was. */
  private stack(base: ZoneEntry[]): void {
    if (!this.woodsOwed && base.length === this.base.length && base.every((e, i) => e === this.base[i])) return;
    this.base = base;
    this.layWoods();
  }

  /** A wood, or something that may lie over one, came, went, was hidden or changed its outline: laid again before the next frame. */
  private woodsMoved(): void {
    if (this.woodsOwed) return;
    this.woodsOwed = true;
    queueMicrotask(() => { if (this.woodsOwed) this.layWoods(); });
  }

  private woodsOwed = false;
  /** The hem of each step's woods, and of each wood that lets the ground shine through, by its step and its id; the beds by their width. */
  private hems = new Map<string, Strokes>();
  private hemsMade = 0;

  /**
   * The woods in sight, each a step darker than the one it lies in, and everything else under or over them
   * (`zone-woods.ts`). One path holds the outlines of all the woods of a step and draws nothing itself; their hem of
   * crowns is two uses of it, a row of light dots and the ground's own on them, and the grounds lie over the inner
   * halves. So hundreds of woods cost two strokes, and each keeps one path, which is the one that is pressed.
   *
   * A wood with an opacity of its own is faded as one, hem and ground together, so it is drawn by itself: its path takes
   * the presses and shows nothing.
   *
   * Where a track or a road is in sight every line lies over the areas too, and the dark beds of them all, one stroke for
   * each width, right under the lowest line: no bed lies on another line. The tracks and roads come last, whichever was
   * drawn first: they go over a brook as a ford does.
   */
  private layWoods(): void {
    this.woodsOwed = false;
    const base = this.disposed ? [] : this.base.filter(e => this.entries.get(e.shape.id) === e);
    const seen = (e: ZoneEntry): boolean => isWoodEntry(e) && e.visible && this.layerVisible;
    const { under, steps, lines } = weaveWoods(base, e => ({
      points: e.shape.points,
      as: e.shape.mode === 'line' ? 'line' : seen(e) ? 'wood' : e.shape.ink?.island ? 'sand' : 'area',
    }));
    const hems = new Map<string, Strokes>();
    const laid = steps.flatMap(({ woods, over }, step) => {
      for (const e of woods) if (e.step !== step) { e.step = step; this.applyStyle(e); }
      const shared = woods.filter(e => !isFaint(e));
      const hem = (key: string, of: ZoneEntry[]): Strokes[] => {
        const its = this.hemOf(key, step, of);
        if (its) hems.set(key, its);
        return its ? [its] : [];
      };
      return [...(shared.length > 0 ? hem(String(step), shared) : []), ...shared, ...woods.filter(isFaint).flatMap(e => [...hem(`${step}:${e.shape.id}`, [e]), e]), ...over];
    });
    const beds = lines.filter(e => bedOf(e) && e.visible && this.layerVisible);
    const laidBeds = [...new Set(beds.map(e => bedOf(e)!.width))].sort((a, b) => b - a).flatMap(width => {
      const its = this.bedUnder(`bed:${width}`, beds.filter(e => bedOf(e)!.width === width));
      if (its) hems.set(`bed:${width}`, its);
      return its ? [its] : [];
    });
    for (const [key, gone] of this.hems) if (!hems.has(key)) this.dropStrokes(gone);
    this.hems = hems;
    // No wood and no track in sight: the order that was asked for, the lines where they stand in it.
    const inOrder = laidBeds.length === 0 ? lines : [...lines.filter(e => !bedOf(e)), ...lines.filter(bedOf)];
    const order = steps.length + laidBeds.length === 0 ? base : [...under, ...laid, ...laidBeds, ...inOrder];
    if (order.length === this.stacked.length && order.every((e, i) => e === this.stacked[i])) return;
    this.stacked = order;
    this.bringInOrder(order);
  }

  /** The hem of these woods, made once and then moved with them; for one that is faint the ground too, all faded as one. */
  private hemOf(key: string, step: number, woods: ZoneEntry[]): Strokes | null {
    const outlines = woods.map(e => (e.visibleLayer as L.Polygon).getLatLngs() as L.LatLng[][]);
    const { wood, pattern } = woods[0].shape.ink!;
    const faint = isFaint(woods[0]);
    let its = this.hems.get(key) ?? null;
    if (its) its.outlines.setLatLngs(outlines);
    else {
      const { apart, dot, inner } = wood!;
      const look = woodLook(wood!, step);
      const dots = { 'stroke-dasharray': `0 ${apart}`, 'stroke-linecap': 'round' };
      its = this.strokesOf(`atlas-hem-${this.seq}-${++this.hemsMade}`, 'atlas-hem', outlines, dot, [
        { stroke: look.hem, 'stroke-width': String(dot), ...dots }, { stroke: look.ground, 'stroke-width': String(inner), ...dots },
        // The path itself fills nothing; this one use tells it what to fill with.
        ...(faint ? [{ style: `--atlas-wood-ground: url(#${ensureInkPattern(this.map, pattern!, look.crown, look.ground)})` }] : []),
      ], faint);
      if (its && faint) (its.outlines.getElement() as SVGPathElement).style.fill = 'var(--atlas-wood-ground, none)';
    }
    if (faint) its?.uses[0].setAttribute('opacity', String(Math.max(FAINTEST, woods[0].shape.opacity ?? 1)));
    return its;
  }

  /** The bed under all the lines of one look, made once and then moved with them. */
  private bedUnder(key: string, lines: ZoneEntry[]): Strokes | null {
    const outlines = lines.map(e => (e.visibleLayer as L.Polyline).getLatLngs() as L.LatLng[]);
    const its = this.hems.get(key);
    if (its) { its.outlines.setLatLngs(outlines); return its; }
    const { color, opacity, width } = bedOf(lines[0])!;
    return this.strokesOf(`atlas-bed-${this.seq}-${++this.hemsMade}`, 'atlas-bed', outlines, width,
      [{ stroke: color, 'stroke-opacity': String(opacity), 'stroke-width': String(width), 'stroke-linecap': 'round' }], false, true);
  }

  /** An island came, went, was hidden or changed its outline: the shores are drawn again, once for all of it, before the next frame. */
  private shoresMoved(): void {
    if (this.shoresOwed) return;
    this.shoresOwed = true;
    queueMicrotask(() => { if (this.shoresOwed) this.drawShores(); });
  }

  private shoresOwed = false;
  private shores: Strokes | null = null;

  /**
   * The shore bands of all the islands in sight, each band one stroke round every one of them, the widest lowest: where
   * two shores are close they share one water, and hundreds of islands cost six strokes (`strokesOf`).
   */
  private drawShores(): void {
    this.shoresOwed = false;
    const islands = [...this.entries.values()].filter(e => e.shape.ink?.island && e.visible && this.layerVisible);
    const bands = islands[0]?.shape.ink?.shore ?? [];
    if (this.disposed || bands.length === 0) {
      if (this.shores) this.dropStrokes(this.shores);
      this.shores = null;
      return;
    }
    // As they are drawn now, an outline in somebody's hand too.
    const outlines = islands.map(e => (e.visibleLayer as L.Polygon).getLatLngs() as L.LatLng[][]);
    if (this.shores) { this.shores.outlines.setLatLngs(outlines); return; }
    this.shores = this.strokesOf(`atlas-shores-${this.seq}`, 'atlas-shores', outlines, bands[0].width,
      bands.map(band => ({ class: 'atlas-shore', stroke: band.color, 'stroke-width': String(band.width) })));
    if (!this.shores) return;
    this.shores.outlines.bringToBack();
    this.shores.outlines.getElement()!.after(...this.shores.uses);
  }

  /**
   * One path that holds many outlines and draws nothing itself, and its uses, each a stroke round every one of them, the
   * first lowest: they follow the path wherever Leaflet puts it. `reach`: the widest stroke, so how far beyond the pane
   * an outline is still needed. `asOne`: the uses in a group, to be faded together. `open`: they are lines, not areas.
   */
  private strokesOf(id: string, className: string, outlines: L.LatLng[][] | L.LatLng[][][], reach: number, strokes: Array<Record<string, string>>, asOne = false, open = false): Strokes | null {
    const options = { className, fill: false, interactive: false, renderer: getZoneSvgRendererForMap(this.map), weight: reach };
    const layer = (open ? L.polyline(outlines as L.LatLng[][], options) : L.polygon(outlines, options)).addTo(this.layerGroup);
    const path = layer.getElement() as SVGPathElement | undefined;
    if (!path) { this.layerGroup.removeLayer(layer); return null; }
    path.id = id;
    // What a use sets itself counts only where the path says nothing.
    for (const its of ['stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap']) path.removeAttribute(its);
    const uses = strokes.map(stroke => {
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      for (const [k, v] of Object.entries({ href: `#${id}`, 'pointer-events': 'none', ...stroke })) use.setAttribute(k, v);
      return use;
    });
    let parts: SVGElement[] = uses;
    if (asOne) {
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      group.append(...uses);
      parts = [group];
    }
    path.after(...parts);
    return { outlines: layer, uses: parts };
  }

  private dropStrokes(s: Strokes): void {
    s.uses.forEach(u => u.remove());
    this.layerGroup.removeLayer(s.outlines);
  }

  private disposed = false;

  private bringInOrder(ordered: Array<ZoneEntry | Strokes>): void {
    for (const e of ordered) {
      if ('uses' in e) {
        e.outlines.bringToFront();
        e.outlines.getElement()?.after(...e.uses);
        continue;
      }
      for (const u of e.underLayers) u.bringToFront();
      e.visibleLayer.bringToFront();
      e.hitLayer?.bringToFront();
    }
    this.raiseOnTop();
  }

  /** Add or replace a zone shape. Idempotent — calling twice for the same id replaces. */
  addZone(shape: ZoneShape): void {
    if (this.entries.has(shape.id)) {
      this.updateZone(shape.id, shape);
      return;
    }
    const entry = this.buildEntry(shape);
    this.entries.set(shape.id, entry);
    this.outlineMoved(entry);
    this.raiseOnTop();
    if (!this.layerVisible) entry.visibleLayer.setStyle({ opacity: 0, fillOpacity: 0 });
  }

  /** Update a zone's points / color / opacity / label. */
  updateZone(id: string, patch: Partial<ZoneShape>): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    const nextShape: ZoneShape = { ...entry.shape, ...patch };

    // Geometry change?
    const pointsChanged =
      patch.points !== undefined &&
      !pointsEqual(entry.shape.points, patch.points);
    // A sync hands over a new list of the same points: the old one stays, and with it whatever was worked out from it.
    if (!pointsChanged) nextShape.points = entry.shape.points;
    if (isWoodEntry(entry) && nextShape.opacity !== entry.shape.opacity) this.woodsMoved();
    const modeChanged = patch.mode !== undefined && patch.mode !== entry.shape.mode;
    // A styled map's treatment builds layers of its own (shore bands, a name
    // along a line): a change of treatment rebuilds, like a change of shape.
    const inkChanged = 'ink' in patch && patch.ink !== entry.shape.ink;

    if (modeChanged || inkChanged) {
      // Mode change → rebuild (different primitive: polygon vs polyline).
      this.rebuild(entry, nextShape);
      return;
    }
    if (pointsChanged && patch.points) {
      // Points-only change — mutate the existing SVG path in place via
      // setLatLngs. Avoids the dragend visual flicker the previous rebuild
      // path caused (Titus's smoke test: "in editmode, when i drag a
      // marker, the lines look a bit glitchy"). The handlers and selection
      // state stay intact since the primitive doesn't change.
      const layer = entry.visibleLayer as L.Path & {
        setLatLngs?: (latlngs: L.LatLng[]) => void;
      };
      if (typeof layer.setLatLngs === 'function') {
        entry.shape = nextShape;
        this.setDrawnPoints(entry);
        if (entry.hitLayer) entry.hitLayer.setLatLngs(this.hitLatLngs(nextShape));
        this.applyStyle(entry);
        // Vertex dots reposition on next selection/edit state change; cheap
        // to re-show when selected.
        if (entry.selected) this.showVertexDots(entry);
        // Label position should follow centroid/midpoint for selected zones.
        if (entry.labelMarker && nextShape.labelText) {
          const anchor = labelAnchorFor(nextShape);
          entry.labelMarker.setLatLng(storageToLeaflet(anchor, this.canvasHeight));
        }
        return;
      }
      // Fallback path (shouldn't happen for polygon/polyline — both have setLatLngs).
      this.rebuild(entry, nextShape);
      return;
    }

    // Style-only update.
    entry.shape = nextShape;
    this.applyStyle(entry);
    // Label create/update/remove. The popover toggles zone_labels mode at
    // runtime, which flips labelText between zone.name and undefined for the
    // SAME existing zone — so updateZone must dynamically build OR tear down
    // the labelMarker, not just patch the icon of an existing one. Without
    // this branch, switching from 'never' → 'always' did nothing on already-
    // rendered zones (labelMarker was never created during buildEntry).
    if (alongLine(nextShape)) {
      this.setLabelAlong(entry);
    } else if (patch.labelText !== undefined || ('labelText' in patch)) {
      const desired = nextShape.labelText;
      if (desired && entry.labelMarker) {
        entry.labelMarker.setIcon(this.buildLabelIcon(desired, nextShape.labelBelow, nextShape.ink));
        entry.labelMarker.setLatLng(storageToLeaflet(labelAnchorFor(nextShape), this.canvasHeight));
      } else if (desired && !entry.labelMarker) {
        entry.labelMarker = this.buildLabelMarker(nextShape);
        entry.labelMarker.addTo(this.layerGroup);
      } else if (!desired && entry.labelMarker) {
        this.layerGroup.removeLayer(entry.labelMarker);
        entry.labelMarker = undefined;
      }
    }
  }

  /** The zone's layers made anew; what was being done with it goes on: chosen, and in the middle of its shaping. */
  private rebuild(before: ZoneEntry, shape: ZoneShape): void {
    this.removeZone(shape.id);
    this.addZone(shape);
    this.setVertexDotsSuppressed(shape.id, before.vertexDotsSuppressed);
    this.setZoneEditing(shape.id, before.editing);
    if (before.selected) this.setZoneSelected(shape.id, true);
  }

  /** Paths of somebody else's in the zones' drawing that stay over every zone, whatever is made or ordered anew: a shaping's stretches. */
  keepOnTop(paths: readonly L.Path[]): void {
    this.onTop = paths;
    this.raiseOnTop();
  }

  private onTop: readonly L.Path[] = [];
  private raiseOnTop(): void {
    for (const p of this.onTop) p.bringToFront();
  }

  removeZone(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.hideVertexDots(entry);
    for (const u of entry.underLayers) this.layerGroup.removeLayer(u);
    this.outlineMoved(entry);
    this.layerGroup.removeLayer(entry.visibleLayer);
    if (entry.hitLayer) this.layerGroup.removeLayer(entry.hitLayer);
    if (entry.labelMarker) this.layerGroup.removeLayer(entry.labelMarker);
    entry.labelAlong?.remove();
    this.entries.delete(id);
  }

  setZoneSelected(id: string, selected: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.selected = selected;
    this.applyStyle(entry);
  }

  setZoneVisible(id: string, visible: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.visible !== visible) this.outlineMoved(entry);
    entry.visible = visible;
    this.applyStyle(entry);
  }

  /** Toggle the entire zones layer (used by canvas toolbar "show/hide zones"). */
  setLayerVisible(visible: boolean): void {
    this.layerVisible = visible;
    this.shoresMoved();
    this.woodsMoved();
    for (const entry of this.entries.values()) {
      this.applyStyle(entry);
    }
  }

  isLayerVisible(): boolean {
    return this.layerVisible;
  }

  isZoneVisible(id: string): boolean {
    const entry = this.entries.get(id);
    return Boolean(entry && entry.visible && this.layerVisible);
  }

  /** Programmatic hover (the zone panel's rows light the map the way the cursor does). */
  setZoneHovered(id: string, hovered: boolean): void {
    const entry = this.entries.get(id);
    if (!entry || entry.hovered === hovered) return;
    entry.hovered = hovered;
    this.applyStyle(entry);
  }

  /** Number of zones currently rendered. */
  count(): number {
    return this.entries.size;
  }

  hasZone(id: string): boolean {
    return this.entries.has(id);
  }

  /** Snapshot of zone ids currently rendered. Used by syncZones to detect
   * overlays that no longer correspond to an existing zone (deletion). */
  getZoneIds(): string[] {
    return Array.from(this.entries.keys());
  }

  /** The label's DOM element (undefined when the zone has no label or the
   *  marker is not on the map yet). The density layer culls by class on it. */
  getLabelElement(id: string): HTMLElement | undefined {
    return this.entries.get(id)?.labelMarker?.getElement() as HTMLElement | undefined;
  }

  getZoneMode(id: string): 'polygon' | 'line' | undefined {
    return this.entries.get(id)?.shape.mode;
  }

  /** The zone whose name, drawn and seen, lies at a point of the window. */
  zoneNamedAt(clientX: number, clientY: number): string | undefined {
    for (const [id, e] of this.entries) {
      const el = e.labelMarker?.getElement();
      const r = el?.querySelector('span')?.getBoundingClientRect();
      if (el && r?.width && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom && getComputedStyle(el).opacity !== '0') return id;
    }
    return undefined;
  }

  /** Where the label marker sits, in container pixels (undefined without a label). */
  getLabelPoint(id: string): { x: number; y: number } | undefined {
    const marker = this.entries.get(id)?.labelMarker;
    if (!marker) return undefined;
    const pt = this.map.latLngToContainerPoint(marker.getLatLng());
    return { x: pt.x, y: pt.y };
  }

  /** The zone's points in container pixels, as stored. */
  getOutline(id: string): Point[] {
    return (this.entries.get(id)?.shape.points ?? []).map(p => this.onContainer(p));
  }

  /**
   * An area's point farthest from its shore, in container pixels, or null where a smaller area in sight lies there.
   * Worked out once per outline: a sync hands every zone a new list of the same points.
   */
  getInnermostPoint(id: string): Point | null {
    const entry = this.entries.get(id);
    if (!entry) return null;
    const { points } = entry.shape;
    if (!entry.innermost || !pointsEqual(entry.innermost.of, points)) entry.innermost = { of: points, at: poleOfInaccessibility(points) };
    const { at } = entry.innermost;
    const size = Math.abs(polygonArea(points));
    for (const [other, e] of this.entries) {
      if (other === id || e.shape.mode !== 'polygon' || !this.isZoneVisible(other)) continue;
      if (pointInPolygon(at, e.shape.points) && Math.abs(polygonArea(e.shape.points)) < size) return null;
    }
    return this.onContainer(at);
  }

  /** The outline, as stored, of this zone where it is an area in sight; null for a line, a hidden one, or none. */
  getArea(id: string): Point[] | null {
    const shape = this.entries.get(id)?.shape;
    return shape?.mode === 'polygon' && shape.points.length > 2 && this.isZoneVisible(id) ? shape.points : null;
  }

  /** The outline, as stored, of the smallest area in sight that this spot lies in; null in none. */
  areaAround(spot: Point): Point[] | null {
    let best: Point[] | null = null;
    for (const [id, { shape }] of this.entries) {
      if (shape.mode !== 'polygon' || !this.isZoneVisible(id) || !pointInPolygon(spot, shape.points)) continue;
      if (!best || polygonArea(shape.points) < polygonArea(best)) best = shape.points;
    }
    return best;
  }

  /** Whether any of the zone's bounds is in sight. */
  isOnScreen(id: string, screen: { w: number; h: number }): boolean {
    const bounds = (this.entries.get(id)?.visibleLayer as { getBounds?: () => L.LatLngBounds } | undefined)?.getBounds?.();
    if (!bounds?.isValid()) return false;
    const a = this.map.latLngToContainerPoint(bounds.getNorthWest()), b = this.map.latLngToContainerPoint(bounds.getSouthEast());
    return Math.max(a.x, b.x) > 0 && Math.min(a.x, b.x) < screen.w && Math.max(a.y, b.y) > 0 && Math.min(a.y, b.y) < screen.h;
  }

  private onContainer(p: Point): Point {
    const c = this.map.latLngToContainerPoint(storageToLeaflet(p, this.canvasHeight));
    return { x: c.x, y: c.y };
  }

  /**
   * An inked line's name along it, for the density layer: its text
   * element and the line it follows in container px, in reading order.
   */
  getAlongLabel(id: string): {
    el: SVGTextElement;
    points: Array<{ x: number; y: number }>;
    /** A river's stretches on land, as shares of its length: its name keeps to them. */
    land?: Array<[number, number]>;
  } | undefined {
    const entry = this.entries.get(id);
    if (!entry?.labelAlong || !entry.labelAlong.isConnected) return undefined;
    const points = this.hitLatLngs(entry.shape).map(ll => {
      const p = this.map.latLngToContainerPoint(ll);
      return { x: p.x, y: p.y };
    });
    if (!entry.shape.ink?.clipToLand || entry.editing) return { el: entry.labelAlong, points };
    const r = this.inkRegions();
    return { el: entry.labelAlong, points, land: landSpansAlong(this.readingPoints(entry.shape), r.land, r.water) };
  }

  /** Where along its line the name sits, as a share of the line's length. */
  setAlongLabelShare(id: string, share: number): void {
    const tp = this.entries.get(id)?.labelAlong?.firstChild as SVGTextPathElement | null | undefined;
    tp?.setAttribute('startOffset', `${Math.round(share * 1000) / 10}%`);
  }

  /**
   * How big the zone is ON SCREEN right now: the diagonal of its bounding
   * box in container pixels. The density layer ranks zone labels by it
   * (a river across the map keeps its name; a forty-pixel route drops).
   * Zero for an entry without geometry.
   */
  getZoneScreenExtent(id: string): number {
    const entry = this.entries.get(id);
    if (!entry) return 0;
    const layer = entry.visibleLayer as L.Path & { getBounds?: () => L.LatLngBounds };
    const bounds = layer.getBounds?.();
    if (!bounds || !bounds.isValid()) return 0;
    const a = this.map.latLngToContainerPoint(bounds.getNorthWest());
    const b = this.map.latLngToContainerPoint(bounds.getSouthEast());
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  /**
   * Fast live-update of a zone's polygon/polyline points without rebuilding
   * the underlying Leaflet primitive (ZD4 — live outline during edit-mode
   * drags). Uses L.Polyline.setLatLngs which mutates the existing SVG path
   * in place; cheap enough to fire per drag frame. Does NOT update the
   * cached `shape.points` (caller is in a transient state — the canonical
   * write happens on dragend through the normal store flow → applyStyle).
   *
   * If `id` isn't tracked or the layer doesn't expose setLatLngs, no-op.
   */
  setZonePointsLive(id: string, points: Point[]): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    const layer = entry.visibleLayer as L.Path & {
      setLatLngs?: (latlngs: L.LatLng[]) => void;
    };
    if (typeof layer.setLatLngs !== 'function') return;
    const latLngs = points.map(p => storageToLeaflet(p, this.canvasHeight));
    layer.setLatLngs(latLngs);
    this.outlineMoved(entry);
    // Hit-overlay (line zones) needs the same update so click target stays
    // accurate during drag.
    if (entry.hitLayer) entry.hitLayer.setLatLngs(latLngs);
  }

  onZoneClick(handler: ZoneClickHandler): void {
    this.onClick = handler;
  }

  /** See `clickFallsThrough`: when `fn()` is true, zone clicks reach the map. */
  setClickFallsThrough(fn: () => boolean): void {
    this.clickFallsThrough = fn;
  }

  onZoneContextMenu(handler: ZoneContextHandler): void {
    this.onContext = handler;
  }

  onZoneDoubleClick(handler: ZoneDblClickHandler): void {
    this.onDblClick = handler;
  }

  /** Tear down — removes all layers and event subscriptions. */
  dispose(): void {
    this.disposed = true;
    for (const id of Array.from(this.entries.keys())) this.removeZone(id);
    this.map.off('zoomend', this.reinkOnZoom);
    this.map.removeLayer(this.layerGroup);
  }

  // ----- internals -----

  private buildEntry(shape: ZoneShape): ZoneEntry {
    const latLngs = this.drawnLatLngs(shape, false);
    const color = shape.color ?? DEFAULT_COLOR;
    const opacity = shape.opacity ?? DEFAULT_OPACITY;

    let visibleLayer: L.Path;
    let hitLayer: L.Polyline | undefined;

    // Force SVG renderer for zone shapes. Leaflet2DManager defaults to
    // L.canvas() which has unreliable dashArray support for polygons —
    // edit-mode's dashed outline (applyStyle sets dashArray: '5, 5' when
    // editing) renders as solid under canvas. SVG renderer guarantees
    // dashed strokes for both polygon AND polyline (found in
    // Titus's smoke test). One shared renderer per map.
    const renderer = getZoneSvgRendererForMap(this.map);

    // Shore bands go in first, so they sit under the land they ring.
    const underLayers: L.Path[] = [];
    if (shape.mode === 'polygon' && shape.ink?.shore && !shape.ink.island) {
      for (const band of shape.ink.shore) {
        const u = L.polygon(latLngs, {
          color: band.color, weight: band.width, opacity: 1, fill: false, interactive: false, renderer,
        });
        u.addTo(this.layerGroup);
        underLayers.push(u);
      }
    }

    if (shape.mode === 'polygon') {
      visibleLayer = L.polygon(latLngs, {
        color,
        fillColor: color,
        fillOpacity: opacity,
        weight: UNSELECTED_WEIGHT,
        opacity: 0.9,
        renderer,
      });
    } else {
      visibleLayer = L.polyline(latLngs, {
        color,
        weight: UNSELECTED_WEIGHT,
        opacity: 0.9,
        renderer,
      });
      // Invisible hit-overlay for line zones (wider click target).
      hitLayer = L.polyline(this.hitLatLngs(shape), {
        color: '#000000',
        weight: LINE_HIT_WEIGHT,
        opacity: 0,
        interactive: true,
        // A name runs along this path: unclipped, so its middle is
        // the line's middle and the density layer can say where it prints.
        noClip: alongLine(shape),
        renderer,
      });
    }

    visibleLayer.addTo(this.layerGroup);
    hitLayer?.addTo(this.layerGroup);

    // Wire interaction handlers. Both the visible and hit layers forward
    // clicks to the same zone callback. Leaflet natively suppresses the
    // single `click` event that would otherwise precede a `dblclick`, so
    // separate handlers don't need a manual timeout dance.
    const self = this;
    const wire = (layer: L.Layer) => {
      layer.on('click', (e: L.LeafletMouseEvent) => {
        // Pin placement armed → let the click reach the map so the pin lands
        // here, instead of eating it to select the zone. Not stopping
        // propagation is what lets the map's own click handler fire.
        if (self.clickFallsThrough?.()) return;
        L.DomEvent.stopPropagation(e);
        self.onClick?.(shape.id, e);
      });
      layer.on('dblclick', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stop(e);
        self.onDblClick?.(shape.id, e);
      });
      layer.on('contextmenu', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        self.onContext?.(shape.id, e);
      });
      // Hover events for hover-only labels. Mouseover fades the
      // label in; mouseout fades it out. Cheap — opacity on the divIcon's DOM
      // element. Wired on BOTH visible + hit layers since line zones have a
      // wider invisible hit area than the visible stroke.
      layer.on('mouseover', () => {
        const e = self.entries.get(shape.id);
        if (!e || e.hovered) return;
        // A finger hovers over nothing: the browser says so after a tap, and until the next tap nothing takes it back.
        // A Pin put on an island brought the island's name up beside the Pin's own. A name shown by pointing alone still comes.
        if (lastWasFinger() && !e.shape.labelHoverOnly) return;
        e.hovered = true;
        self.applyStyle(e);
      });
      layer.on('mouseout', () => {
        const e = self.entries.get(shape.id);
        if (!e || !e.hovered) return;
        e.hovered = false;
        self.applyStyle(e);
      });
    };
    wire(visibleLayer);
    if (hitLayer) wire(hitLayer);

    const entry: ZoneEntry = {
      visibleLayer,
      hitLayer,
      shape,
      selected: false,
      visible: true,
      vertexDots: [],
      vertexDotsSuppressed: false,
      editing: false,
      hovered: false,
      underLayers,
    };

    if (alongLine(shape)) {
      this.setLabelAlong(entry);
    } else if (shape.labelText) {
      entry.labelMarker = this.buildLabelMarker(shape);
      entry.labelMarker.addTo(this.layerGroup);
    }

    return entry;
  }

  /**
   * An inked line's name, written along it: an SVG `<textPath>` on the
   * hit layer's path, which runs left to right. Kept beside the paths in the
   * zone renderer's svg; created, renamed or removed to match `labelText`.
   */
  private setLabelAlong(entry: ZoneEntry): void {
    const text = entry.shape.labelText;
    const path = (entry.hitLayer as (L.Path & { _path?: SVGPathElement }) | undefined)?._path;
    if (!text || !path?.parentNode) {
      entry.labelAlong?.remove();
      entry.labelAlong = undefined;
      return;
    }
    const NS = 'http://www.w3.org/2000/svg';
    if (!path.id) path.id = `atlas-ink-line-${this.seq}-${entry.shape.id}`;
    if (!entry.labelAlong) {
      const t = document.createElementNS(NS, 'text');
      // A change of kind rebuilds the entry (inkChanged), so the class is set once.
      t.setAttribute('class', `atlas-ink-line-label atlas-ink-${entry.shape.ink?.kind ?? 'line'}`);
      t.setAttribute('dy', '-4');
      const tp = document.createElementNS(NS, 'textPath');
      tp.setAttribute('href', `#${path.id}`);
      tp.setAttribute('startOffset', '50%');
      tp.setAttribute('text-anchor', 'middle');
      t.appendChild(tp);
      path.parentNode.appendChild(t);
      entry.labelAlong = t;
    }
    // textContent: world text never becomes markup (conv. 93).
    (entry.labelAlong.firstChild as SVGTextPathElement).textContent = text;
  }

  /**
   * Show vertex dots on a selected zone. Each marker position gets a small
   * cyan dot rendered above the polygon. Read-only — drag-edit handles are
   * rendered by the edit module which suppresses these dots via
   * `setVertexDotsSuppressed`. Idempotent — calling repeatedly rebuilds.
   *
   * Uses L.Marker + DivIcon (NOT L.CircleMarker) so the dots render in
   * markerPane alongside any edit-mode handles, ensuring identical
   * sub-pixel positioning between the two visual states.
   */
  private showVertexDots(entry: ZoneEntry): void {
    this.hideVertexDots(entry);
    if (entry.vertexDotsSuppressed) return;
    // Read-only vertex dots: plain cyan circles, NO inner order number.
    // Numbers are reserved for actionable states (draft + edit handles) where
    // the order matters operationally. Outside edit, they're visual noise.
    // (Titus's read: "maybe DONT show the little number labels
    // when a zone is selected but not edit mode. only when editmode.")
    entry.shape.points.forEach((p) => {
      const latlng = storageToLeaflet(p, this.canvasHeight);
      const icon = L.divIcon({
        className: 'atlas-zone-vertex-dot',
        html: '',
        iconSize: [10, 10],
        iconAnchor: [5, 5],
      });
      const dot = L.marker(latlng, {
        icon,
        interactive: false,
        keyboard: false,
      });
      dot.addTo(this.layerGroup);
      entry.vertexDots.push(dot);
    });
  }

  private hideVertexDots(entry: ZoneEntry): void {
    for (const d of entry.vertexDots) {
      this.layerGroup.removeLayer(d);
    }
    entry.vertexDots = [];
  }

  /**
   * Suppress / unsuppress the read-only vertex dots for a zone. Called by
   * the edit module on enter (suppress, then render its own draggable
   * handles in their place) and exit (unsuppress, dots come back).
   *
   * Polygon outline + selection glow remain unchanged.
   */
  setVertexDotsSuppressed(id: string, suppressed: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.vertexDotsSuppressed === suppressed) return;
    entry.vertexDotsSuppressed = suppressed;
    if (suppressed) {
      this.hideVertexDots(entry);
    } else if (entry.selected) {
      this.showVertexDots(entry);
    }
  }

  /**
   * Mark a zone as editing or not. Editing-state changes outline to dashed
   * (parity with create-mode preview) without touching color or weight.
   * Idempotent — safe to call repeatedly with the same value.
   */
  setZoneEditing(id: string, editing: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.editing === editing) return;
    entry.editing = editing;
    // Inked: the handles sit on the stored points, so the path draws them plain while editing.
    // A clipped river draws whole too, so its handles out at sea sit on it.
    if (entry.shape.ink && (entry.shape.ink.rough > 0 || entry.shape.ink.clipToLand)) this.setDrawnPoints(entry);
    this.applyStyle(entry);
  }

  private applyStyle(entry: ZoneEntry): void {
    const color = entry.shape.color ?? DEFAULT_COLOR;
    const opacity = entry.shape.opacity ?? DEFAULT_OPACITY;
    const showShape = entry.visible && this.layerVisible;
    // Hover reads like a light selection (Titus: "hover would
    // highlight the whole road, river, chora"): selected weight, full
    // stroke opacity, a notch more fill, and the label revealed even when
    // the density layer culled it.
    const lit = entry.selected || entry.hovered;
    const restWeight = entry.shape.weight ?? UNSELECTED_WEIGHT;
    const weight = lit ? restWeight + (SELECTED_WEIGHT - UNSELECTED_WEIGHT) : restWeight;
    const style: L.PathOptions = {
      color,
      weight,
      opacity: showShape ? (lit ? 1 : 0.9) : 0,
      // Editing state renders dashed outline (ZC6) so the user sees at a
      // glance "this zone's geometry is mutable right now." Same dash pattern
      // as the draft-mode preview for visual continuity (zone-drawing).
      // Otherwise the kind's own pattern (routes dashed, rivers solid).
      dashArray: entry.editing ? '5, 5'
        : entry.shape.dash === 'dashed' ? '8, 6'
        : entry.shape.dash === 'dotted' ? '2, 5'
        : undefined,
    };
    if (entry.shape.mode === 'polygon') {
      style.fillColor = color;
      style.fillOpacity = showShape ? (entry.hovered && !entry.selected ? Math.min(1, opacity + 0.15) : opacity) : 0;
    }
    const ink = entry.shape.ink;
    const wood = ink?.wood && woodLook(ink.wood, entry.step);
    if (ink) {
      // A styled map: the kind's treatment draws the zone. Lit adds a
      // pixel of ink, so a stroke-less forest still answers the cursor.
      style.color = ink.stroke;
      style.weight = ink.weight + (lit ? 1 : 0);
      style.opacity = showShape ? (ink.weight > 0 ? ink.strokeOpacity : lit ? 0.6 : 0) : 0;
      style.dashArray = entry.editing ? '5, 5' : ink.dash;
      // Its hem is shared, so a wood that is lit has a line of its own along it, as strong as any area's.
      if (wood && lit) { style.color = wood.hem; style.weight = SELECTED_WEIGHT; style.opacity = showShape ? 1 : 0; }
      if (entry.shape.mode === 'polygon') {
        const fill = ink.pattern ? `url(#${ensureInkPattern(this.map, ink.pattern, wood?.crown ?? ink.patternColor ?? ink.stroke, wood?.ground ?? ink.patternBg)})` : ink.fill;
        style.fillColor = fill ?? ink.stroke;
        style.fillOpacity = showShape && fill && !isFaint(entry) ? 1 : 0;
      }
      for (const u of entry.underLayers) u.setStyle({ opacity: showShape ? 1 : 0 });
      if (entry.labelAlong) {
        const shown = showShape && !(entry.shape.labelHoverOnly && !entry.hovered);
        entry.labelAlong.style.opacity = shown ? '1' : '0';
      }
    }
    entry.visibleLayer.setStyle(style);
    if (entry.labelMarker) {
      const labelEl = entry.labelMarker.getElement();
      if (labelEl) {
        // Label visibility rules:
        //   - Zone hidden / layer hidden → always 0
        //   - labelHoverOnly + not hovered → 0
        //   - Otherwise → 1
        // CSS transition on the label span gives a smooth fade.
        let opacity: string;
        if (!showShape) opacity = '0';
        else if (entry.shape.labelHoverOnly && !entry.hovered) opacity = '0';
        else opacity = '1';
        (labelEl as HTMLElement).style.opacity = opacity;
        labelEl.classList.toggle('atlas-label-revealed', Boolean(entry.hovered && showShape));
        // The chip's hairline takes the zone's colour: with kinds
        // coloured, a river's name reads as a river's name.
        const span = labelEl.querySelector('span') as HTMLElement | null;
        if (span && !isLettered(ink)) span.style.borderColor = wood?.hem ?? color;
      }
    }
    // Selected styling: drop-shadow glow on the SVG path + show vertex dots.
    // The glow uses a CSS class on the underlying SVG element so it can be
    // toggled without re-applying style on every notification.
    const visibleEl = (entry.visibleLayer as L.Path & { _path?: SVGElement })._path;
    if (visibleEl) {
      if (entry.selected && showShape) {
        visibleEl.classList.add('atlas-zone-selected');
      } else {
        visibleEl.classList.remove('atlas-zone-selected');
      }
      visibleEl.classList.toggle('atlas-zone-hovered', Boolean(entry.hovered && !entry.selected && showShape));
      visibleEl.classList.toggle('atlas-zone-ink', isLettered(ink));
    }
    if (entry.selected && showShape) {
      this.showVertexDots(entry);
    } else {
      this.hideVertexDots(entry);
    }
    // A hidden zone is drawn at opacity 0, so it must stop taking the pointer
    // too (#280): an earlier era lying over the one on show stole its clicks
    // and hovers, and a kind hidden by its eye still selected on a click.
    const hitEl = (entry.hitLayer as (L.Path & { _path?: SVGElement }) | null | undefined)?._path;
    for (const el of [visibleEl, hitEl]) {
      if (el) el.style.pointerEvents = showShape ? '' : 'none';
    }
  }

  private buildLabelMarker(shape: ZoneShape): L.Marker {
    const anchor = labelAnchorFor(shape);
    const latlng = storageToLeaflet(anchor, this.canvasHeight);
    return L.marker(latlng, {
      icon: this.buildLabelIcon(shape.labelText ?? '', shape.labelBelow, shape.ink),
      interactive: false,
      keyboard: false,
    });
  }

  private buildLabelIcon(text: string, below?: boolean, ink?: InkTreatment): L.DivIcon {
    const safe = escapeText(text);
    return L.divIcon({
      className: 'atlas-zone-label' + (below ? ' atlas-zone-label-below' : '')
        + (isLettered(ink) ? ` atlas-zone-label-ink atlas-ink-${ink.kind}` : ''),
      html: `<span>${safe}</span>`,
      iconSize: undefined as unknown as L.PointExpression,
      iconAnchor: [0, 0] as L.PointTuple,
    });
  }
}

/** A treatment of a map style: its names are lettering on the drawing. An island of the sea, a wood and a track keep their chips. */
export function isLettered(ink: InkTreatment | undefined): ink is InkTreatment {
  return ink !== undefined && !ink.island && !ink.wood && !ink.bed;
}

/** An inked line whose kind writes its name along it (rivers, roads). */
function alongLine(shape: ZoneShape): boolean {
  return shape.mode === 'line' && Boolean(shape.ink?.labelAlong);
}

/**
 * The fill patterns a styled map uses, once per zone renderer's svg.
 * `userSpaceOnUse` puts them in the renderer's layer-pixel space, which a pan
 * does not move: the hatch travels with its shape and stays the same size on
 * screen at every zoom. One per shape and colour (`inkPatternId`), made the
 * first time a zone asks for it. Two mounted maps carry identical copies
 * under the same ids, so whichever one a `url(#…)` resolves to draws the same.
 */
const PATTERN_BODY: Record<InkPattern, (c: string) => string> = {
  hatch: c => `<line x1="0" y1="0" x2="0" y2="6" stroke="${c}" stroke-width="1.1" stroke-opacity="0.75"/>`,
  stipple: c => `<circle cx="2" cy="2" r="1.1" fill="${c}"/><circle cx="6.5" cy="6" r="0.9" fill="${c}"/>`,
  marsh: c => `<line x1="1" y1="4" x2="7" y2="4" stroke="${c}" stroke-width="0.9"/><line x1="8" y1="8" x2="12" y2="8" stroke="${c}" stroke-width="0.9"/>`,
  // The designer's contour dots (a style study)
  dots: c => `<circle cx="2.5" cy="2.5" r="0.9" fill="${c}" opacity="0.85"/><circle cx="7.5" cy="7.5" r="0.6" fill="${c}" opacity="0.6"/>`,
  // The designer's modern-atlas grids (map-atlas.ts): forest dots, marsh dashes, a territory's faint hatch
  fdots: c => `<circle cx="2" cy="2" r="0.85" fill="${c}" opacity="0.8"/><circle cx="6" cy="6" r="0.6" fill="${c}" opacity="0.6"/>`,
  dashes: c => `<line x1="1" y1="3" x2="5" y2="3" stroke="${c}" stroke-width="0.6" opacity="0.75"/><line x1="7" y1="3" x2="11" y2="3" stroke="${c}" stroke-width="0.6" opacity="0.75"/>`,
  thinhatch: c => `<line x1="0" y1="0" x2="0" y2="18" stroke="${c}" stroke-width="0.4" opacity="0.14"/>`,
  // The designer's hatched textures (map-hatched.ts): one ink, the kind in the texture
  rhatch: c => `<line x1="0" y1="0" x2="0" y2="6" stroke="${c}" stroke-width="0.85" opacity="0.85"/>`,
  trees: c => `<line x1="2" y1="4" x2="2" y2="7" stroke="${c}" stroke-width="0.7" opacity="0.75"/>`
    + `<circle cx="2" cy="3.5" r="0.7" fill="none" stroke="${c}" stroke-width="0.5" opacity="0.75"/>`
    + `<line x1="5.5" y1="5" x2="5.5" y2="7" stroke="${c}" stroke-width="0.55" opacity="0.7"/>`
    + `<circle cx="5.5" cy="4.5" r="0.5" fill="none" stroke="${c}" stroke-width="0.4" opacity="0.7"/>`,
  hmarsh: c => [[1, 2, 4], [6, 2, 9], [3, 5, 6], [8, 5, 10], [0, 5, 1]]
    .map(([x1, y, x2]) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${c}" stroke-width="0.5" opacity="0.75"/>`).join(''),
  grain: c => [[2, 3, 0.4, 0.65], [7, 5, 0.35, 0.6], [4, 9, 0.4, 0.65], [10, 10, 0.35, 0.6], [9, 1, 0.3, 0.55]]
    .map(([cx, cy, r, o]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}" opacity="${o}"/>`).join(''),
  // A wood's crowns, few and faint, on the ground of its step
  crowns: c => `<path d="M8 14a5 5 0 0 1 10 0M31 33a5 5 0 0 1 10 0M27 9a3.6 3.6 0 0 1 7.2 0" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round"/>`,
  crosshatch: c => `<line x1="0" y1="0" x2="0" y2="14" stroke="${c}" stroke-width="0.35" opacity="0.14"/>`
    + `<line x1="0" y1="0" x2="14" y2="0" stroke="${c}" stroke-width="0.35" opacity="0.14"/>`,
};
const PATTERN_TILE: Record<InkPattern, { w: number; h: number; rotate?: number }> = {
  hatch: { w: 6, h: 6, rotate: 35 },
  stipple: { w: 9, h: 9 },
  marsh: { w: 14, h: 8 },
  dots: { w: 10, h: 10 },
  fdots: { w: 8, h: 8 },
  dashes: { w: 12, h: 6 },
  thinhatch: { w: 18, h: 18, rotate: 45 },
  rhatch: { w: 6, h: 6, rotate: 45 },
  trees: { w: 7, h: 7 },
  hmarsh: { w: 10, h: 7 },
  grain: { w: 12, h: 12 },
  crowns: { w: 46, h: 38 },
  crosshatch: { w: 14, h: 14, rotate: 30 },
};

function ensureInkPattern(map: L.Map, pattern: InkPattern, color: string, bg?: string): string {
  const id = inkPatternId(pattern, color, bg);
  const svg = (getZoneSvgRendererForMap(map) as L.Renderer & { _container?: SVGSVGElement })._container;
  if (!svg) return id;
  let defs = svg.querySelector('defs[data-atlas-ink]');
  if (!defs) {
    defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    defs.setAttribute('data-atlas-ink', '');
    svg.prepend(defs);
  }
  if (!defs.querySelector(`#${id}`)) {
    // The colour is a preset's constant, never world text; checked anyway (conv. 93).
    const c = hexColourOr(color, '#000000');
    const tile = PATTERN_TILE[pattern];
    const ground = bg ? `<rect width="${tile.w}" height="${tile.h}" fill="${hexColourOr(bg, '#ffffff')}"/>` : '';
    const turn = tile.rotate ? ` patternTransform="rotate(${tile.rotate})"` : '';
    defs.insertAdjacentHTML('beforeend',
      `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${tile.w}" height="${tile.h}"${turn}>${ground}${PATTERN_BODY[pattern](c)}</pattern>`);
  }
  return id;
}

/** Where a zone's label anchors: bottom-centre when `labelBelow`, else the
 *  centroid (polygon) / longest-segment midpoint (line). */
function labelAnchorFor(shape: ZoneShape): Point {
  // A LINE always anchors at its midpoint. The `below` anchor is a bounding-box
  // bottom edge, which for a line drifts the label far under the lowest
  // endpoint (Titus's launch note: the line label sat too far below the
  // line). A line has no interior to sit a label "inside", so midpoint + the
  // small CSS below-nudge keeps it reading against the line itself. Polygons
  // keep the below/centroid choice.
  if (shape.mode === 'line') return lineMidAnchor(shape.points);
  // On a styled map an area's name is lettering inside it: the point
  // farthest from its outline, which a bay or a crescent cannot push outside.
  if (isLettered(shape.ink)) return poleOfInaccessibility(shape.points);
  if (shape.labelBelow) return bottomCenter(shape.points);
  return centroid(shape.points);
}

/** Bottom-centre of the points' bounding box. Screen-bottom = MIN storage-y
 *  (storage is bottom-left: lat = y), so the label hangs off the
 *  zone's lowest edge, horizontally centred. */
export function bottomCenter(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  let minX = Infinity, maxX = -Infinity, minY = Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
  }
  return { x: (minX + maxX) / 2, y: minY };
}

function pointsEqual(a: Point[], b: Point[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].x !== b[i].x || a[i].y !== b[i].y) return false;
  }
  return true;
}

function centroid(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

/** The middle of a line's longest part. */
export function lineMidAnchor(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return { ...points[0] };
  let bestIdx = 0;
  let bestLen2 = -1;
  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1].x - points[i].x;
    const dy = points[i + 1].y - points[i].y;
    const l2 = dx * dx + dy * dy;
    if (l2 > bestLen2) {
      bestLen2 = l2;
      bestIdx = i;
    }
  }
  const a = points[bestIdx];
  const b = points[bestIdx + 1];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

