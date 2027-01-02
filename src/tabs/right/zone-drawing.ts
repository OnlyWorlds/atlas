/**
 * Drawing a zone: the shape in hand and what becomes of it (DESIGN_ZONES.md §2).
 *
 * One shape is in hand across the whole of Atlas at a time, on one map. Nothing of it is written before Keep. Its
 * parts: the strokes (`zone-draft-trace.ts`, their rules in `zone-stroke.ts`), what the map shows of it
 * (`zone-draft-preview.ts`), the strip and the question of its name (`zone-drawing-overlay.ts`), the write
 * (`zone-keep.ts`), and the bar that stands after it (`map-after-bar.ts`).
 *
 * The one law here: a shape or a typed name goes only by Again, by Cancel, by Escape on the strip, or with its map's
 * tab. So the toolbar's buttons turn the shape rather than begin another, a placement asked for from the toolbar waits
 * for the name, and a Keep that fails leaves everything as it was.
 */

import L from 'leaflet';
import { getState, patchSlice, subscribe } from '../../core/state';
import { getActiveStore } from '../../core/active-store';
import { worldIsViewOnly } from '../../core/view-only';
import { resolveStyle } from '../../core/world-styles';
import { supertypeForNewZone } from '../../core/zone-shape-word';
import { inText } from '../../core/bidi';
import { lastWasFinger, onHandChange, typingIsAtHand } from '../../core/last-pointer';
import { problemFor } from '../../core/problems';
import type { WorldMap, Zone } from '../../core/types';
import type { FolderStore } from '../../store/folder-store';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../../sync/sync-attach';
import { storageToLeaflet } from '../../visualization/leaflet-2d/CoordinateUtils';
import { snapToAxis, findClosestSegment, type Point } from '../../visualization/leaflet-2d/ZoneGeometry';
import type { ToastManager } from '../../ui/toast-manager';
import { showProblem } from '../../ui/problem-fixes';
import { sayQuietly } from '../../ui/say-quietly';
import { openZoneCreateModal, type ZoneCreateValues } from '../../ui/zone-create-modal';
import { clampToCanvas } from './map-tab-pin-drag';
import type { MapTabCacheEntry } from './map-tab-cache';
import { closeMapBar, locationToPut, mayGiveLook, showKeptBar } from './map-after-bar';
import { drawEmptyLines } from './map-empty-line';
import { barSlotOf } from './map-bar-slot';
import { fitAboveKeyboard, type KeyboardFit } from './map-keyboard-fit';
import { setLayerHidden } from './map-layer-switches';
import { mapShows, whenMapLeft } from './map-left';
import { isRuled, namesTrack, TRACK_COLOUR } from './map-track';
import { mayHoldWoods } from './map-wood';
import { buildPreview, type DraftPreview } from './zone-draft-preview';
import { startTrace, type Trace } from './zone-draft-trace';
import { listenForDraftKeys, type DraftKeys } from './zone-draft-keys';
import { buildDrawInvite, mapIsBare, type DrawInvite } from './draw-invite';
import { buildDrawingOverlay, CUT_WORDS, type DrawingOverlayRefs } from './zone-drawing-overlay';
import { keepShape, takeBack } from './zone-keep';
import { isShape, LEAST, nextStep, withoutLastStep, withStroke, type DraftPoint, type DrawMode, type Landing, type MapSize } from './zone-stroke';

export type { DrawMode } from './zone-stroke';

interface ActiveDraft {
  mode: DrawMode;
  entry: MapTabCacheEntry;
  mapId: string;
  worldId: string;
  points: DraftPoint[];
  layer: L.LayerGroup;
  preview: DraftPreview;
  overlay: DrawingOverlayRefs;
  toasts: ToastManager;
  trace: Trace | null;
  /** The strip asks the shape's name. */
  asking: boolean;
  /** The Location its map was begun from (Draw its map). `unsaid`: no press offers its name, and a shape given that name is it all the same. */
  of?: { id: string; unsaid?: true };
  /** A Keep is writing: the map takes no points, and nothing ends the draft but its map's tab. */
  saving: boolean;
  /** What the form behind More was sent with, where its write failed. */
  more: Pick<ZoneCreateValues, 'supertype' | 'subtype'>;
  /** Ids of a failed Keep still to be taken back, and the store they are in. */
  left: string[];
  store: FolderStore | null;
  /** Whom the strip speaks to: the hand that pressed last, once that press is through. */
  finger: boolean;
  keyboard: KeyboardFit | null;
  /** What an empty map says until it is touched; null on any other. */
  invite: DrawInvite | null;
  offs: Array<() => void>;
}

let active: ActiveDraft | null = null;
let keys: DraftKeys | null = null;

export interface DrawOptions {
  /** Strokes from the start. A finger's drawing always has them. */
  trace?: boolean;
  /** The Location whose map this begins. */
  of?: { id: string; unsaid?: true };
}

export const isDrawing = (): boolean => active !== null;

export function getActiveDraft(): { mode: DrawMode; mapId: string; markerCount: number; asking: boolean; trace: boolean } | null {
  if (!active) return null;
  return { mode: active.mode, mapId: active.mapId, markerCount: active.points.length, asking: active.asking, trace: active.trace !== null };
}

const sizeOf = (d: ActiveDraft): MapSize => {
  const { canvasWidth: width, canvasHeight: height } = d.entry.manager.getConfig();
  return { width, height };
};

/**
 * Begin to draw on this map (the toolbar's two buttons, z and l, Draw more). While something is drawn there already, that goes on, turned to `mode`; a shape in hand
 * on another map is shown instead, with its question: there is one at a time, and it is never dropped for a new one.
 */
export function startDrawing(entry: MapTabCacheEntry, mode: DrawMode, toasts: ToastManager, opts: DrawOptions = {}): void {
  // The backstop under every door (toolbar, z and l): a view-only world
  // starts no draft its finish would be refused (conv. 149).
  if (worldIsViewOnly()) return;
  if (active) {
    if (active.entry === entry) { setDrawMode(mode); return; }
    if (showShapeInHand()) return;
    cancelDrawing();
  }
  const lMap = entry.manager.getMap();
  if (!lMap) return;
  // One thing waits for a press at a time: a placement, or the bar that offered one, gives way to the drawing.
  if (getState().ui.pinPlacement) patchSlice('ui', { ...getState().ui, pinPlacement: null });
  closeMapBar();
  keys ??= listenForDraftKeys({
    // Only while its map is what the person sees: under another tab, or in a shut drawer, a key is somebody else's.
    waitsForKeys: () => active !== null && !active.saving && !getState().ui.pinPlacement && mapShows(active.mapId, active.worldId),
    escape: () => { if (active?.asking) closeQuestion(); else cancelDrawing(); },
    enter: () => { if (active?.asking) active.overlay.field.focus(); else askName(); },
    shift: held => active?.overlay.root.classList.toggle('shift-held', held),
  });

  const layer = L.layerGroup().addTo(lMap);
  const overlay = buildDrawingOverlay({
    onUndo: undoLast,
    onDone: askName,
    onCancel: cancelDrawing,
    onTrace: setTrace,
    onMode: setDrawMode,
    onKeep: () => { void keep(); },
    onItIs: () => { const name = active && ownName(active); if (!active || !name) return; active.overlay.field.value = name; void keep(); },
    onAgain: again,
    onMore: () => { void openMore(); },
    onClose: closeQuestion,
  });
  const draft: ActiveDraft = {
    mode, entry, mapId: entry.mapId, worldId: entry.worldId, points: [], layer,
    preview: buildPreview({ layer, size: () => sizeOf(draft), mode: () => draft.mode, points: () => draft.points }),
    overlay, toasts, trace: null, asking: false, ...(opts.of ? { of: opts.of } : {}), saving: false, more: { supertype: undefined, subtype: undefined }, left: [], store: null, finger: lastWasFinger(),
    keyboard: null, invite: mapIsBare(entry.mapId, getState().data.elements) ? buildDrawInvite() : null, offs: [],
  };
  active = draft;
  barSlotOf(entry).appendChild(overlay.root);
  // Pins and names take no press while one draws (the stylesheet), and the cursor is a crosshair.
  entry.container.classList.add('atlas-zone-drawing');
  entry.container.style.cursor = 'crosshair';
  if (draft.invite) {
    entry.container.appendChild(draft.invite.root);
    const touched = (): void => uninvite(draft);
    entry.container.addEventListener('pointerdown', touched, { capture: true, once: true });
    draft.offs.push(() => { entry.container.removeEventListener('pointerdown', touched, { capture: true }); touched(); });
  }
  draft.offs.push(
    onHandChange((finger, pressed) => {
      const turn = (): void => { if (active !== draft) return; draft.finger = finger; if (finger) setTrace(true); refresh(); };
      // The strip's own buttons stay under the press that changed the hand: they move once it is through.
      if (pressed instanceof Node && overlay.root.contains(pressed)) afterThisPress(turn); else turn();
    }),
    // Nothing drawn yet, and the map is left or something is to be placed on it: the drawing ends. A shape stays.
    whenMapLeft(entry.mapId, entry.worldId, endIfEmpty),
    subscribe(() => {
      if (getState().ui.pinPlacement) endIfEmpty();
      // Something came to stand on the map meanwhile, by a sync or from another tab: it is not empty any more.
      if (draft.invite && !mapIsBare(draft.mapId, getState().data.elements)) uninvite(draft);
    }),
  );
  // On an empty map a drag draws, whichever button began it: the field says so, and there is nothing to move to yet.
  if (opts.trace === true || lastWasFinger() || draft.invite) setTrace(true);
  refresh();
  drawEmptyLines();
}

/** The words on an empty map go, and the strip says its own again. */
function uninvite(d: ActiveDraft): void {
  if (!d.invite) return;
  d.invite.root.remove();
  d.invite = null;
  if (active === d) refresh();
}

/** After the click this press ends in, or a moment after a press that ends in none. */
function afterThisPress(run: () => void): void {
  let done = false;
  const once = (): void => { if (!done) { done = true; run(); } };
  document.addEventListener('click', () => setTimeout(once, 0), { once: true, capture: true });
  document.addEventListener('pointerup', () => setTimeout(once, 400), { once: true, capture: true });
  document.addEventListener('pointercancel', once, { once: true, capture: true });
}

function endIfEmpty(): void {
  if (active && active.points.length === 0) cancelDrawing();
}

/** The map of a shape in hand in this world, which nothing may be done to unasked. */
export const shapeInHand = (worldId: string): string | null =>
  (active && active.worldId === worldId && isShape(active.mode, active.points) ? active.mapId : null);

/** A shape in hand, brought into sight with its question. False: there is none. */
function showShapeInHand(): boolean {
  if (!active || !isShape(active.mode, active.points)) return false;
  const { ui } = getState();
  const at = ui.rightTabs.findIndex(t => t.kind === 'map' && t.mapId === active!.mapId);
  if (at >= 0 && at !== ui.rightActiveIndex) patchSlice('ui', { ...ui, rightActiveIndex: at });
  askName();
  return true;
}

/** Something else wants this map's presses. True: it may have them. A shape in hand is asked its name first. */
export function drawingGivesWay(mapId: string): boolean {
  if (!active || active.mapId !== mapId) return true;
  if (active.saving || showShapeInHand()) return false;
  cancelDrawing();
  return true;
}

/** Area or Line: the shape in hand turns, and nothing of it goes. */
export function setDrawMode(mode: DrawMode): void {
  if (!active || active.saving || active.mode === mode) return;
  active.mode = mode;
  // Two points were a line and are no area: there is nothing to name yet.
  if (active.asking && !isShape(mode, active.points)) closeQuestion();
  redraw();
}

/** Strokes on or off. Off, a drag moves the map, and a press places one point either way. */
export function setTrace(on: boolean): void {
  const d = active;
  if (!d || (d.trace !== null) === on) return;
  const map = d.entry.manager.getMap();
  if (!map) return;
  d.trace?.stop();
  d.trace = on ? startTrace({
    map, layer: d.layer, size: () => sizeOf(d), mode: () => d.mode,
    waits: () => d.saving || getState().ui.pinPlacement !== null,
    landed: l => landed(d, l),
  }) : null;
  refresh();
}

function landed(d: ActiveDraft, l: Exclude<Landing, { fate: 'tap' }>): void {
  if (active !== d || d.saving) return;
  if (l.fate === 'nothing') { d.overlay.say(l.outside ? 'The map ends here.' : ''); return; }
  d.points = withStroke(d.points, l.points, d.mode);
  redraw();
  d.overlay.say(l.cut ? CUT_WORDS : '');
  if (d.asking) caretInName(d); else askName();
}

/**
 * Distance threshold (storage-space units) within which a press beside the area's outline goes into it, between the
 * two points it lies by, instead of after the last one: what the shaping of a finished zone does too (ZD5).
 */
const INSERT_WITHIN = 20;

/** A press on the map while one draws (map-tab-interactions.ts). */
export function placeMarkerAt(raw: Point, width: number, height: number): void {
  const d = active;
  if (!d || d.saving || d.trace?.swallowsClick()) return;
  // While the name is asked a finger's tap is no corner: it shuts the keyboard, or lands beside a button. A mouse is
  // exact, and goes on. Strokes go on for both.
  if (d.asking && lastWasFinger()) return;
  let point: Point = { x: clampToCanvas(Math.round(raw.x), width), y: clampToCanvas(Math.round(raw.y), height) };
  // Snapped before it is decided where the point goes, so a snapped one is placed in the outline too.
  const last = d.points[d.points.length - 1];
  if (keys?.shiftHeld() && last) point = snapToAxis(last, point);
  const placed: DraftPoint = { ...point, step: nextStep(d.points) };
  // An area only: a line is drawn in its order, and a press near an earlier stretch goes on from its end.
  const near = d.mode === 'polygon' && d.points.length >= 2 ? findClosestSegment(point, d.points, d.points.length >= 3) : null;
  if (near && near.distance <= INSERT_WITHIN) d.points.splice(near.index + 1, 0, placed);
  else d.points.push(placed);
  d.overlay.say('');
  redraw();
  if (d.asking) caretInName(d);
}

export function undoLast(): void {
  if (!active || active.saving || active.points.length === 0) return;
  active.points = withoutLastStep(active.points);
  active.overlay.say('');
  // What is left is no shape: there is nothing to name yet. A name typed already stays for the next.
  if (active.asking && !isShape(active.mode, active.points)) closeQuestion();
  redraw();
}

/** The caret goes into the name where a keyboard is at hand; under a finger it would bring one up that nobody asked for. */
function caretInName(d: ActiveDraft): void {
  if (typingIsAtHand()) d.overlay.field.focus({ preventScroll: true });
}

/** The name this area may be kept under as the very Location its map was begun from, as it is called now; null where it may not. */
function ownName(d: ActiveDraft): string | null {
  const put = d.of && !d.of.unsaid && d.mode === 'polygon' ? locationToPut(d.worldId) : null;
  return put?.zoneless && put.el.id === d.of!.id ? put.name.trim() || null : null;
}

/** The strip becomes the question. */
export function askName(): void {
  const d = active;
  if (!d || d.asking) return;
  if (!isShape(d.mode, d.points)) {
    d.toasts.info(`${d.mode === 'polygon' ? 'Polygon' : 'Line'} needs at least ${LEAST[d.mode]} markers`);
    return;
  }
  d.asking = true;
  // Begun from a Location's own card, an island's shore is that Location's, and round an inn it is not: one press says so.
  d.overlay.itIs(ownName(d));
  const map = d.entry.manager.getMap();
  if (map) d.keyboard = fitAboveKeyboard(map, d.overlay.field, d.overlay.root, () => (d.points.length ? L.latLngBounds(d.points.map(p => storageToLeaflet(p))) : null));
  refresh();
  if (typingIsAtHand()) caretInName(d); else sayQuietly('What is this?');
}

/** The strip again, the shape and the typed name as they are. */
function closeQuestion(): void {
  if (!active) return;
  active.asking = false;
  active.keyboard?.stop();
  active.keyboard = null;
  refresh();
}

/** The shape goes, the drawing goes on, and a name typed for it stays for the next. */
function again(): void {
  if (!active || active.saving) return;
  active.points = [];
  active.overlay.say('');
  closeQuestion();
  redraw();
}

/** The name of a shape kept with nothing typed. */
const defaultName = (mode: DrawMode): string =>
  findUniqueZoneName(mode === 'polygon' ? NEW_AREA : 'New line', getState().data.elements.filter((e): e is Zone => e.type === 'zone'));

/** The form with the name typed so far; its Cancel comes back to the question. */
async function openMore(): Promise<void> {
  const d = active;
  if (!d || d.saving) return;
  const values = await openZoneCreateModal({ shape: d.mode, defaultName: d.overlay.field.value.trim() || defaultName(d.mode), ...d.more });
  // The map's tab may have closed under the form.
  if (!values || active !== d) return;
  d.overlay.field.value = values.name;
  d.more = { supertype: values.supertype, subtype: values.subtype };
  await keep();
}

/** The sand of a line that is a track or a road by its name, on a Map with no picture and no style, where no world style rule says how its kind looks (DESIGN_MAPS.md §3.14). */
function ownColour(d: ActiveDraft, name: string): string | undefined {
  if (d.mode !== 'line' || !namesTrack(name) || !mayGiveLook(d.worldId)) return undefined;
  const { data: { elements }, styles } = getState();
  // As `keepShape` writes it: a rule for every line counts too.
  if (isRuled(resolveStyle(styles.rules, { type: 'zone', supertype: supertypeForNewZone(d.more.supertype, d.mode), subtype: d.more.subtype }))) return undefined;
  const map = elements.find((e): e is WorldMap => e.type === 'map' && e.id === d.mapId);
  return map && mayHoldWoods(map, elements) ? TRACK_COLOUR : undefined;
}

/** How soon a list that could not be read is asked for again, and how long that is said. */
const READ_AGAIN_MS = 1500;
const READ_AGAIN_SAID_MS = 8000;

/** Keep: the shape as it is now, under its name, and the bar after it. */
async function keep(): Promise<void> {
  const d = active;
  if (!d || d.saving || !isShape(d.mode, d.points)) return;
  const store = getState().active?.worldId === d.worldId ? getActiveStore() : null;
  if (!store) { d.overlay.say('This world is not open, so it was not saved. Open it from the sidebar, then press Keep again.'); return; }
  const name = d.overlay.field.value.trim() || defaultName(d.mode);
  const hadFocus = d.overlay.root.contains(document.activeElement);
  d.saving = true;
  d.overlay.hold(true);
  d.overlay.say('');
  const kept = await keepShape(store, { mapId: d.mapId, mode: d.mode, points: d.points.map(p => ({ x: p.x, y: p.y })), name, ...d.more, color: ownColour(d, name) }, d.left);
  if (!kept.ok) {
    d.saving = false;
    if (kept.err) console.error('[zone-drawing] keep failed:', kept.err);
    // Its tab closed under the write: the strip that would say so is gone.
    if (active !== d) { showProblem(kept.err ?? new Error('the map is gone'), { doing: 'saving the zone', toasts: d.toasts }); return; }
    d.left = kept.left;
    d.store = store;
    d.overlay.hold(false);
    d.overlay.say(kept.gone ? 'This map is not in the world any more, so it was not saved.'
      : `It was not saved. ${problemFor(kept.err, { inline: true, doing: d.mode === 'line' ? 'saving the line' : 'saving the zone' }).sentence}`);
    return;
  }
  d.left = [];
  // It is saved, whatever comes after: a second Keep of it would make a twin. No stroke lands until the list is read.
  let here: unknown = null;
  try {
    here = await refreshElementsAfterWrite(store);
  } catch (err) {
    console.error('[zone-drawing] the list could not be read after a keep:', err);
    d.toasts.info(`${inText(name)} is saved. The list could not be read again; it comes back by itself.`, READ_AGAIN_SAID_MS);
    requestPushIfLinked();
    setTimeout(() => { void refreshElementsAfterWrite(store).catch(() => {}); }, READ_AGAIN_MS);
  }
  if (active === d) end();
  // Not once its world left the screen: the zone is another world's.
  if (!here) return;
  setLayerHidden(d.entry, 'zones', false); // one just drawn is seen
  showKeptBar(d.entry, d.toasts, { zoneId: kept.zone.id, name, mode: d.mode, trace: d.trace !== null, focus: hadFocus, of: d.of?.id });
}

/** The drawing is over and nothing of it stays. */
export function cancelDrawing(): void {
  if (!active || active.saving) return;
  end();
}

/** Its map's tab is being taken down. */
export function disposeDraftForMap(mapId: string): void {
  if (active?.mapId === mapId) end();
}

// ----- internals -----

function end(): void {
  const d = active;
  if (!d) return;
  active = null;
  // What a failed Keep could not take back is tried once more: nobody will press Keep for it again.
  const { store } = d;
  if (d.left.length > 0 && store) void takeBack(store, d.left).then(() => refreshElementsAfterWrite(store)).catch(() => {});
  d.offs.forEach(off => off());
  d.keyboard?.stop();
  d.trace?.stop();
  d.layer.clearLayers();
  try { d.entry.manager.getMap()?.removeLayer(d.layer); } catch { /* the map is gone */ }
  d.entry.container.classList.remove('atlas-zone-drawing');
  d.entry.container.style.cursor = '';
  paintToolbar(d.entry, null);
  d.overlay.root.remove();
  drawEmptyLines();
}

function redraw(): void {
  active?.preview.draw();
  refresh();
}

/** The toolbar's lit button is the shape being drawn. */
function paintToolbar(entry: MapTabCacheEntry, mode: DrawMode | null): void {
  for (const m of ['polygon', 'line'] as const) {
    entry.toolbar.querySelector(`button[data-action="draw-${m}"]`)?.classList.toggle('is-active', m === mode);
  }
}

function refresh(): void {
  const d = active;
  if (!d) return;
  paintToolbar(d.entry, d.mode);
  d.overlay.update({ finger: d.finger, mode: d.mode, count: d.points.length, trace: d.trace !== null, invited: d.invite !== null }, d.asking);
  d.invite?.update(d.mode, d.finger, d.trace !== null);
}

/**
 * Find the first unused zone name in the "<base>" / "<base> (2)" / "<base> (3)"
 * series (DESIGN_ZONES.md §2.6).
 */
/** What an area is called that was kept without a name, and whether one bears a name of that sort. */
const NEW_AREA = 'New zone';
export const isGivenZoneName = (name: string): boolean => name.startsWith(NEW_AREA) && /^(?: \(\d+\))?$/.test(name.slice(NEW_AREA.length));

export function findUniqueZoneName(base: string, zones: Zone[]): string {
  const taken = new Set(zones.map(z => z.name));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${base} (${i})`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base} (${Date.now()})`; // ridiculous fallback
}
