# Atlas — Zones Subsystem Design

**Version**: 1.0 (2026-05-16) — foundation design
**Status**: All foundation + visual bouts (F0-F5, V1-V5, Z + ZC1-ZC10 + ZD1-ZD6) shipped.
**Scope**: The zone/marker subsystem — domain model (zone vs marker, OW-canonical), drawing flow, edit flow, UI surfaces, atlas-extension visual prefs, cascade rules, hit-testing, test fixtures, deferred work.
**Companion**: `DESIGN_MAPS.md` owns map-level surfaces (canvas toolbar, visual settings popover, chip-strip docking). This doc owns zone-specific behavior. Cross-reference where needed.

---

## Why this doc exists

Zones are not maps. The temptation is to bolt zones into `DESIGN_MAPS.md` because they live on maps. But:

- **Zones are pure metadata** in OW schema — no map field, no geometry. They are conceptual elements (a Kingdom, a Forest, a Trade Route).
- **Markers** carry both the map relationship and the geometry. A zone's spatial existence is reconstructed from its markers.
- **Drawing and editing** is interaction-heavy and warrants its own design conversation — distinct from map-tab tabs or map-tree UI.

Cramming this into the maps doc would conflate two clean models. Separate file.

---

## Table of contents

1. [Domain model](#1-domain-model)
2. [Drawing flow](#2-drawing-flow)
3. [Edit flow](#3-edit-flow)
4. [UI surfaces (zone-specific)](#4-ui-surfaces-zone-specific)
5. [Atlas-extension visual fields](#5-atlas-extension-visual-fields)
6. [Cascade rules](#6-cascade-rules)
7. [Hit testing](#7-hit-testing)
8. [Sync semantics](#8-sync-semantics)
9. [Test world fixtures](#9-test-world-fixtures)
10. [Out of scope](#10-out-of-scope)
11. (Bout sequence — retired)

---

## 1. Domain model

### 1.1 The OW canonical truth

Verified against `@onlyworlds/sdk` (Zone: index.d.ts:429-439, Marker: 541-548):

```ts
// SDK shape
interface Zone extends BaseElement {
  role?: string;
  start_date?: number;
  end_date?: number;
  phenomena?: ElementIds<Phenomenon>;
  linked_zones?: ElementIds<Zone>;
  context?: string;
  populations?: ElementIds<Collective>;
  titles?: ElementIds<Title>;
  principles?: ElementIds<Construct>;
}

interface Marker extends BaseElement {
  map?: ElementId<Map>;
  zone?: ElementId<Zone>;
  x?: number;
  y?: number;
  z?: number;
  order?: number;
}
```

**Read this carefully**:
- `Zone` has NO map field. NO coordinates. NO geometry. It is pure metadata.
- `Marker` carries BOTH the map relationship AND the zone relationship AND the spatial coords.

The geometric existence of a zone is **emergent**: a zone "appears" on a map IF AND ONLY IF at least one marker references both that zone and that map. The shape of that appearance is reconstructed from sorting those markers by `order`.

A zone can technically span multiple maps (markers across maps, all pointing at the same zone). Atlas v1 UX assumes the common case (zone-per-map drawing) but does not enforce single-map. Cross-map zones are valid storage; rendering shows the zone on every map that has markers for it.

### 1.2 Atlas's current Zone type is wrong — fix in F0

`src/core/types.ts:88-92` declares:

```ts
export interface Zone extends Element {
  type: 'zone';
  map_id: string;          // ← NOT in OW schema
  coordinates?: number[][]; // ← NOT in OW schema
}
```

Both extra fields are removed in F0. Zone becomes:

```ts
export interface Zone extends Element {
  type: 'zone';
  // All other fields come from the SDK schema via the index signature
  // on Element — no explicit listing needed since the schema editor
  // reads from SDK FIELD_SCHEMA.
}
```

`coordinates` was never sync-able and never persisted in a meaningful way. `map_id` was a pre-design speculative addition that the OW schema does not support.

### 1.3 Atlas's Marker type is correct

`src/core/types.ts:94-99`:

```ts
export interface Marker extends Element {
  type: 'marker';
  map_id: string;
  x: number;
  y: number;
}
```

This is mostly aligned — though it's missing `zone_id`, `order`, and `z`. F0 also adds those:

```ts
export interface Marker extends Element {
  type: 'marker';
  map_id: string;
  zone_id?: string;   // optional — a marker can exist without a zone (rare; for orphan-marker support)
  x: number;
  y: number;
  z?: number;
  order?: number;
}
```

`zone_id` is wire-shape (matches OW write API + obsidian-plugin convention + atlas Pin pattern). On read the SDK returns `zone: {id, name}`; the adapter's `adaptRecord` unwraps to `zone_id` per Convention #5.

### 1.4 Derived views

Two derived views matter for UI:

```ts
// Zones present on this map (chip strip filter, etc.)
function listZonesOnMap(mapId: string, markers: Marker[], zones: Zone[]): Zone[] {
  const zoneIds = new Set(
    markers.filter(m => m.map_id === mapId && m.zone_id).map(m => m.zone_id!)
  );
  return zones.filter(z => zoneIds.has(z.id));
}

// A zone's geometry on a given map (the polygon/polyline points, in order)
function zoneGeometry(zoneId: string, mapId: string, markers: Marker[]): Point[] {
  return markers
    .filter(m => m.zone_id === zoneId && m.map_id === mapId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map(m => ({ x: m.x, y: m.y }));
}
```

Both are pure functions over `state.data.elements`. No new store API needed beyond the existing `listMarkers` + `listZones`.

### 1.5 Shape kind: polygon or line

OW Zone schema does NOT carry a "polygon vs line" field directly. Pre-ZD6 convention (inherited from zoner) put it in `Zone.supertype`, but that conflated shape with OW's free-text taxonomy field.

**As of ZD6** atlas stores shape in a local-only extension field `atlas_shape: 'polygon' | 'line'`. The field persists on disk so reloads see it. `Zone.supertype` is now free user-meaningful text again (e.g. "regions", "districts", "biomes"), as is `subtype` ("forest", "road", "plaza"). **The interim (1.52.1, Titus 2026-10-18):** until the schema carries a shape field (his Q1 (c), a council motion), a new zone whose supertype the user left empty gets "polygon" or "line" there, for tools that have no `atlas_shape`; a typed supertype is never touched, and Atlas itself still reads the shape from `atlas_shape` only (`src/core/zone-shape-word.ts`).

**An earlier fix**: `atlas_shape` was originally treated as a "convention" — atlas wrote it locally, but the wire-strip set in `OwClientAdapter.toWireShape` didn't filter it. Real OW rejects unknown fields with 400, so live zone CREATEs failed silently and dependent markers FK-failed (Titus's smoke). The field is now part of `ATLAS_LOCAL_EXTENSION_FIELDS` in `src/core/constants.ts` — same machinery that strips `atlas_color`, `atlas_opacity`, `atlas_label_visible`, `image_media_id` on write and preserves them on pull. The fakes (`statefulOwHandlers` + `FakeOwApiClient`) now mirror real OW's strict-unknown-field validator so regressions of this class surface in tests.

**Cross-tool consequence**: because `atlas_shape` doesn't reach the server, other OW tools (zoner, web app) have no way to know whether a zone is polygon vs line and will guess. A canonical OW schema field is the proper long-term fix (council motion deferred per Titus). For atlas-internal rendering, this is moot — `getZoneShape(zone)` returns the correct value from the local file.

> **SUPERSEDED BY v2 (keel), corrected 2026-07-26.** The two paragraphs above describe the **v1** dialect and are kept as history. Under v2 the extension list is SPLIT (`src/core/constants.ts`): `ATLAS_LOCAL_ONLY_FIELDS` are still stripped on write, but **`ATLAS_WIRE_EXTENSION_FIELDS` — `atlas_color`, `atlas_opacity`, `atlas_label_visible`, `atlas_shape` — now RIDE THE WIRE** via keel's extension passthrough, so zone visuals sync across devices and other tools CAN read the shape. Reading the v1 rule as current would build the opposite behaviour, which is why this note exists rather than a quiet edit.

> **1.75, the standard's shape (schema 00.33.00; Titus's word and the schema owner's, 2026-10-22).** Zone gains `shape`, a string: `polygon` or `line`, lowercase; empty, absent or any other value means not stated, and a reader draws a polygon. Atlas reads it FIRST: a stated `shape` wins over `atlas_shape` and the supertype fallback, which answer only when it is not stated. **1.77 writes it**: keel serves the field since 2026-10-22 11:0x (00.33.00, its migration 0005; before, an unknown bare field was a 422), and SDK 4.54's field schema carries it, so every zone Atlas draws carries `shape` beside `atlas_shape`, and a zone's page shows Shape in its Scope section (a text field, described as "polygon for an area, line for a path"). The interim's supertype word stays until the readers read `shape`; `atlas_shape` stays for an Atlas before 1.75.

Reads go through `getZoneShape(zone)` (in `tabs/right/zone-derived.ts`) which checks the standard's `shape` first (1.75), then `atlas_shape`, and falls back to legacy `supertype` = line/polygon **in any casing** for zones created before ZD6 or by another tool. Default for ambiguous: `'polygon'`. **Never read `zone.supertype` directly to decide rendering** — go through the helper.

> **The other writers.** Only atlas writes `atlas_shape`. zoner writes `supertype: "line"`; the Sikelia world's writer wrote `supertype: "Line"` (318 rivers and routes), and atlas's case-sensitive fallback drew every one as a filled polygon. The fallback is case-folded now. The cross-tool truth stands as written above: a zone from any other tool has nothing but `supertype` to say what it is, and a canonical schema field is still the proper fix (Council motion, deferred). Reported to the schema owner with the recommendation that writers also stamp `atlas_shape` (it rides the v2 wire) until the schema has a field.

Polygons: ≥3 markers, last connects to first (visually closed).
Lines: ≥2 markers, open path.

A zone with 0 or 1 marker is **degenerate** — atlas renders it as a single point marker (the lone marker as a small ring) or nothing (if zero). Doesn't crash. The drawing flow's finish-gate prevents creating these degenerate cases through normal UX.

---

## 2. Drawing flow

### 2.1 State

One shape is in hand across the whole of Atlas at a time, on one map: module state in `src/tabs/right/zone-drawing.ts`, never written before Keep. While it is there the canvas is in drawing mode for that map: a press or a stroke is the shape's, Pins and names take no press (`atlas-zone-drawing` on the canvas), a held finger or a right-click opens nothing. Its parts: `zone-stroke.ts` (what a stroke becomes, pure), `zone-draft-trace.ts` (the pointers), `zone-draft-preview.ts` (what the map shows of it), `zone-draft-keys.ts`, `zone-drawing-overlay.ts` (the strip and the question), `zone-keep.ts` (the write).

**A shape or a typed name goes only by Again, by Cancel, by Escape on the strip, or with its map's tab.** So the toolbar's buttons turn the shape in hand; Put a Location asks its name first; a drawing begun on another map shows the one in hand instead; and a Keep that fails leaves everything as it was. A drawing with nothing in it ends when its map or its drawer is left (`map-left.ts`), so none stays on unseen and holds back the live folder.

### 2.2 Entry

⬡ or ╱ in the canvas toolbar (DESIGN_MAPS.md §12), Z or L on the map, Draw more on the bar after a shape, or Draw its map on Home. Drawing works on **imageless maps too** (markers anchor to the map's stored `width`/`height`; DESIGN_MAPS.md §4.2). While a drawing is open the same buttons and keys turn it to an area or a line and never drop it.

### 2.3 Points by a press

Each press on the canvas places one whole-number point, clamped to the map:
- With shift held and a point before it, it snaps to the nearest 45° axis from that one (§2.4).
- In an area with two points or more, a press within 20 units of the outline goes into the outline there (ZD5). A line is drawn in its order: always at its end.
- While the name is asked, a finger's tap places nothing (it shuts the keyboard, or lands beside a button); a mouse goes on.

A placed point is a numbered disc that can be dragged; the outline is a dashed path in the accent, filled once it is an area.

### 2.4 Shift-snap (perfect rectangles)

With shift held during a press the new point lies on the nearest of the eight directions from the last one, at the press's distance along it. Four shift-clicks at right angles make a rectangle. No special shape type needed.

### 2.5 The strip, and strokes

**An empty map says how to draw on it** (1.176.0, `src/tabs/right/draw-invite.ts`): on a map with no picture and nothing drawn or placed, a shore (or a road, for a line) draws itself in the middle with "Draw a shore here" and how the hand does it, for a mouse or a finger. There a drag draws whichever button began it (Trace is on); with Trace put off the words follow. It takes no press and goes at the first touch of the map, or when something comes to stand on it. Before, the field was gray and the bar over it said "Polygon" and "0 markers"; the bar names no shape beside its switch now, and counts from the first point on.

The strip stands in the map's one spot for words with presses (`map-bar-slot.ts`): under the toolbar, at the canvas's upper edge, where no keyboard comes. The question of the name and the bar after it take turns there, so there are never two bars; a placement's line hides the strip while it waits.

**Two sets of words, told by what was last pressed with** (`src/core/last-pointer.ts`: a finger or a pen, or a mouse), never by the window's width (`stripOf`); the words change only once the press that changed the hand is through, so no button moves away under it:
- A finger: "Draw with your finger", Area | Line, Undo, × (Cancel), in one row, each a finger high. No key names, no count, no degrees. Done joins once a shape is in hand and its name isn't asked. Strokes are always on.
- A mouse: Area | Line, "N markers" from the first point on, Trace (a switch: on, a drag draws; off, it moves the map), the snap hint, the keys, undo, Finish, Cancel.

**A stroke** (`landingOf`):
- It lands as about 90 points at most (more where a scribble turns at each), read at the zoom it began at, none of the stroke farther than 2 screen px from them (DESIGN_MAPS §15), drawn as its outline alone: thirty discs hid the island they stood on. Undo takes the last stroke whole, or the last placed point wherever in the outline it went (`step` on each point).
- A press that moves under 8 screen px is a tap. A longer one that keeps under three points for an area, or two for a line, leaves nothing at all.
- After a stray tap or two, which were no shape, a stroke begins anew: they are no corner of it. After a shape it goes on with it.
- One finger draws, two move and zoom. A second finger in the first 250 ms, or before the stroke is a shape, was a pinch and drops it (`secondFinger`); later it is ignored, and the map doesn't zoom under the stroke either. A cancelled stroke (a turned phone, a call) lands as one let go.
- One that leaves the map is cut at its edge, a line where it runs off, and the strip says "Part of that lay outside the map."
- A finger lifted in full swing is a fling to Chromium, which then swallows the next tap, on Keep as anywhere: past a tap's tremble the stroke's `touchmove` is prevented, so there is none.

### 2.6 Its name, asked on the map

When a stroke lands as a shape, or at Done, Finish or Enter, the strip becomes "What is this?" [name], and Undo, Keep, Again, More (a row of their own in a narrow pane).
- The field is empty; its placeholder suggests what one may have drawn ("an island, a wood, a kingdom" for an area, "a road, a river, a border" for a line; 1.160.0). With nothing typed Keep takes the numbered default ("New zone", "New line (2)"), and More opens with it. Where a mouse or a key was used last the caret goes into it, when the question comes and after each stroke; under a finger it doesn't, since that would bring up a keyboard nobody asked for, and the question is said to a screen reader instead. Enter in it keeps. Z and L do nothing while the name is asked.
- Another stroke goes on with the same shape, the typed name untouched. Undo takes the last stroke or point; where what is left is no shape the strip is back, the typed name kept for the next. Again drops the shape and keeps the drawing and the name.
- Escape in the field lets the caret go; with nothing typed it closes the question too. Elsewhere it closes the question, then the drawing. Enter on a button anywhere is that button's. An Escape that is the drawing's is marked (`escape-mark.ts`), so the drawer stays. Its keys are its own only while its map is what the person sees (`mapShows`): under another tab or in a shut drawer they are whoever's they were.
- More opens the form (`ZoneCreateModal`: name, supertype, subtype) with the name so far; its Cancel comes back to the question.
- When a phone's keyboard comes, the map fits the shape into what is left of it, and gets its view back when the keyboard goes, after a finger only (`map-keyboard-fit.ts`, which reads `visualViewport`: one kind of browser makes the page shorter, the other lays the keyboard over it).

**Keep** (`keepShape`) takes the shape as it is at the press; the map takes no points and the presses are held until it is through. It asks first whether the Map is still there, and again after the last write. One Zone (`shape` and `atlas_shape`; an empty supertype takes the shape's word) and a Marker per point in order, every id chosen beforehand: if a write fails, what this press wrote is taken away again by those ids and nothing else is, an id that would not go is taken away first by the next Keep, or when the drawing is given up, and the strip says that it was not saved, and why. Once it is written the drawing is over, whatever comes after: strokes wait until the list is read back, and a list that can't be is said ("Skerrow is saved. The list could not be read again; it comes back by itself.") and asked for again.

### 2.7 After Keep, and Cancel

No page opens, on a wide window either, and the new Zone isn't selected: the bar after it (DESIGN_MAPS.md §3.9) says what is on the map and offers what may come next. Where a Location's Pin lies inside a new area, it asks first what the area is (§3.10 there).

Cancel (× on a finger's strip) drops the drawing and asks nothing: nothing of it was written.

### 2.8 What zoner does differently (and why we improve)

| Zoner | Atlas (this design) | Why change |
|---|---|---|
| Auto-save on every marker change during draw | Batch save on Keep only | Draw is transient by nature — committing nothing until Keep is cleaner. Avoids dozens of writes + autosave debounce churn. Matches `pin-placement` semantics (no pin exists until the user places it). |
| `originalEditPoints` state backup | HistoryManager snapshot for edit-cancel | One mechanism, not two. HistoryManager already handles undo. |
| Implicit double-click to edit | Explicit "Edit zone shape" button in element-detail | More discoverable. Reduces accidental edit entries. |
| `clickTimeout` debounce for single vs double click | Use Leaflet's native `dblclick` event with click suppression | Cleaner state model, no global timeout to manage. |

---

## 3. Edit flow (as shipped S4)

### 3.1 Entry

Single click selects the zone (highlight + element-detail in middle). Double click enters edit mode. The "Edit shape" button in element-detail's Markers section is an explicit alias for users who don't know the double-click gesture.

Entry points:
- **Double click on the zone polygon/polyline on canvas** (primary gesture, zoner-compatible muscle memory).
- **"Edit shape" button in element-detail Markers section** (alias). Opens the first map this zone has markers on if not already open, then enters edit mode there.

Leaflet's native `dblclick` event natively suppresses the preceding `click`, so no 200ms timeout disambiguation is needed — single click and double click are cleanly distinguished. Atlas does not use zoner's clickTimeout pattern.

On entry:
1. Snapshot all markers belonging to this zone-on-this-map: `Map<markerId, {x, y, order}>`. Stored in the EditSession for cancel restoration.
2. Set `ui.zoneEditing = { zoneId, mapId }`.
3. Map's `doubleClickZoom` disabled (avoids accidental zoom during edit; restored on exit).
4. Canvas container gets `.atlas-zone-editing` class → `cursor: crosshair`.
5. Canvas renders draggable vertex handles (16×16 cyan circles with `cursor: grab`, numbered with the marker's 1-indexed order) at each marker's coords. Replaces the read-only vertex dots from S3 — same visual language, larger size signals interactivity. ZoneOverlay's read-only dots are suppressed for this zone while editing (`setVertexDotsSuppressed(id, true)`); restored on exit.
6. Segment overlays render: 20px-weight invisible polyline between every consecutive pair of markers (including last→first for polygon zones). Opacity 0 by default, 0.3 cyan dashed on hover.
7. Element-detail header's "Edit shape" button flips to "Done editing" + a Cancel ✗ button appears.

```
┌────────────────────────────────────────────────────┐
│  Editing • 5 markers  [↶ undo]  [✓ done]  [✗ cancel] │
└────────────────────────────────────────────────────┘
```

### 3.2 Interactions during edit

- **What changes meanwhile** (1.165.0) - a new name, colour or kind may make the zone's layers anew (`ZoneOverlay.rebuild`): it stays the one being shaped, with its dashes and no resting dots, and the stretches that take a press stay over every zone, however these are made or ordered anew (`keepOnTop`).
- **Drag marker handle** — `dragstart` suppresses subsequent click handlers (50ms guard) so the released marker doesn't fire a stale click. `drag` is preview-only (handle visually follows cursor). `dragend` projects the new latlng back to storage coords, rounds to integer, calls `store.updateMarker(id, {x, y})`, refreshes state, fires `requestPushIfLinked()`, and rebuilds handles+overlays so segment overlays follow the new vertex position.
- **Hover over segment** — overlay opacity 0 → 0.3 (cyan dashed). Mouseout returns to invisible.
- **Click on segment** — compute the midpoint of the two endpoints (`(a.x+b.x)/2, (a.y+b.y)/2`, rounded), bump every marker with order ≥ `i+1` up by one (processed in reverse to avoid collisions), then `createMarker({ map_id, zone_id, x: midX, y: midY, order: i+1 })`. Refresh + rebuild.
- **Right-click on marker handle** — `store.deleteMarker(id)`. Refuses if zone would drop below shape minimum (3 polygon, 2 line) — toasts info instead. Remaining markers' orders renumbered to close the gap.
- **ESC key** — cancel (restore snapshot, see §3.4).
- **Enter key** or **"Done editing" button** — commit + exit (no-op since everything autosaved).

Every action is per-action autosave + `requestPushIfLinked` — no batching, no "Save" button. Cancel via snapshot is the only way to revert.

### 3.3 Done (commit)

`exitEditMode('commit')`:
- Clear `ui.zoneEditing`.
- Remove the edit layer group (handles + segment overlays) from the map.
- Restore default `doubleClickZoom`.
- Remove `.atlas-zone-editing` class from canvas container.

Nothing to "commit" — autosave already persisted every action.

### 3.4 Cancel (restore snapshot)

`exitEditMode('cancel')` → 3-way diff against the snapshot:

1. **In current but NOT in snapshot** — marker was added during edit → `deleteMarker(id)`.
2. **In snapshot but NOT in current** — marker was deleted during edit → `createMarker(id, x, y, order)` to restore.
3. **In both** — if `x`/`y`/`order` mutated, `updateMarker(id, {…revert…})`.

Then tear down overlays + restore map state.

**Edge case**: writes already flushed to server via autosave during the edit. Cancel only undoes locally — the cancel's revert-writes flow to the server on next autosave. Net effect: server eventually converges to the pre-edit state, just with extra updated_at noise. Acceptable tradeoff for v1.

**Aborted edit** (map tab closed mid-edit): `abortEditModeForMap(mapId)` clears `ui.zoneEditing` without running the snapshot restore — the map is gone anyway, restoration would be pointless. Local writes from before the close remain committed.

### 3.5 Renumber-all (chosen approach)

Atlas v1 uses **renumber-all** for marker insertion (not fractional). When inserting between order=2 and order=3, every marker with order ≥ 3 bumps to ≥ 4. The write batch is small (markers in one zone, typically <20) and only happens on explicit insert actions. All bumps coalesce into a single `requestPushIfLinked` debounce window so push hits the server once per insert action.

Renumber on delete too: when a marker is deleted from edit mode, remaining markers' orders close the gap (becomes 0, 1, 2, …).

---

## 4. UI surfaces (zone-specific)

Map-level toolbar/popover/chip-strip surfaces live in DESIGN_MAPS.md §11-13. This section covers zone-specific renderings inside those surfaces.

### 4.1 Canvas zone rendering

`Leaflet2DManager` is extended in F3 with a `zonesLayer: L.LayerGroup`. Z-order: `background < connections < zones < pins < labels < drawing-preview < edit-handles`.

For each zone with markers on the active map:
- **Polygon** (supertype === 'polygon'): `L.polygon(latLngs, options)` with `fillColor = atlas_color ?? '#22d3ee'`, `fillOpacity = atlas_opacity ?? mapPrefs.zone_fill_opacity ?? 0.4`, `color = atlas_color ?? '#22d3ee'`, `weight = selected ? 3 : 2`, `opacity = 0.9`.
- **Line** (supertype === 'line'): `L.polyline(latLngs, options)`. Plus a `L.polyline(latLngs, {weight: 20, opacity: 0})` invisible hit-overlay (per §7).

Rendering reads from `state.data.elements`; subscribes to changes; re-renders only zones whose markers changed (diff-based). Pure-function helpers in F3 (zone-geometry, point-list-equal) make this efficient.

### 4.2 Drawing overlay (transient)

See §2.5 for the strip during draw, §3.1 for edit-mode. Same DOM mount point — a floating div positioned near the top-center of the canvas container, `position: absolute`, dark glass aesthetic.

### 4.3 Zone selection highlight

When `selectedElementId` points at a zone:
- That zone's polygon/polyline renders with `weight: 3` (vs 2 default) and a drop-shadow glow via the `.atlas-zone-selected` class (`filter: drop-shadow(0 0 4px rgba(34, 211, 238, 0.85))`).
- Read-only vertex dots (12×12 cyan circles with the marker's 1-indexed order number) render at each marker point. They share the same numbered cyan visual language as edit handles and draft markers — only the size changes as interaction depth grows (12 read-only → 16 edit handle → 18 draft).
- The dots are NOT interactive outside edit mode (`interactive: false` on the L.Marker). Click on a dot does nothing. To manipulate vertices, enter edit mode (double-click polygon).

### 4.4 Element-detail sections

When the selected element is a Zone, element-detail mounts in middle pane with the standard schema-driven editor PLUS two new sections (V4):

**Zone visuals (local)** — atlas-extension fields, never pushed:
- Color picker (writes `atlas_color`)
- Opacity slider 0–100% (writes `atlas_opacity`, normalized to 0–1)
- Label visible toggle (writes `atlas_label_visible`)
- Hint text: "Visuals are stored locally and not synced to the API."

**Markers**:
- For each marker (sorted by order): row with 1-indexed order # + (x, y) readout + "pan to" button + delete trash icon. Multi-map zones group markers under per-map sub-headers.
- "Edit shape" button at the top — enters edit mode (§3). Flips to "Done editing" + a Cancel ✗ button while editing.
- No "Add marker" button shipped — segment-click insertion (during edit mode) covers single-marker addition naturally. Standalone insert-mode was scoped out as redundant.

When the selected element is a Marker (rare — atlas excludes pin/marker/zone from elements-sidebar but a marker can be reached via the parent zone's Markers list):
- Standard schema editor.
- Plus: "Go to zone" button → selectedElementId = marker.zone_id.

### 4.5 Zone chip strip → toolbar dropdown (ZC9) → the zone panel

> **The fold-out is the zone panel** (`tabs/right/map-zone-panel.ts`; the button and the container's look are unchanged on purpose). Kinds (world-styles `groupByKind`: one row per distinct supertype/subtype pair, "Line · River") are collapsible groups; a kind row carries the rule's **swatch** (a native colour input under a dot; change = a world style rule, §5b), an **eye** (hide the kind on this map, session-only via `entry.hiddenZoneKinds`, like `hiddenPinTypes`), the count, a **tune** button (fill opacity, line weight, stroke solid/dashed/dotted, "label first", write-into-zones, clear) and the caret to its zones. A zone row is the chip below: hover lights the zone on the map (`ZoneOverlay.setZoneHovered`), click selects + navigates + pans, right-click opens the context menu. A search box filters zones by name and opens matching kinds. One kind (a small hand-drawn world) opens itself, so the panel still reads as the flat list it was. Open/closed, search and the tune target live per map tab and survive the per-sync rebuild. **Roles and linked zones.** Kinds are grouped `byRole`: a (supertype, subtype) kind whose zones SHARE `role` values splits into one row per role ("Line · River · major river", a road's segments under the road's name); a kind whose roles are all distinct (14 chorai, "the territory of X") stays one row, and zones with no role keep the key they had before roles. A zone with no marker on this map whose `linked_zones` reach zones on it (Sikelia's 13 historical roads) is listed too (`listLinkedZonesOnMap`), with a route glyph and "N parts": hover lights every part, click selects and pans to them. A kind made only of such zones shows no swatch, tune or eye (nothing of its own is drawn). The rest of this section describes the chip a row still is.

The first bottom-of-canvas chip strip was replaced (ZC9) with a right-anchored dropdown on the canvas toolbar. The chip rendering is the same; only the container changed.

**Toolbar trigger** (in `map-tab-toolbar.ts`): a "Zones (N)" button shows count badge + caret; click toggles a floating panel anchored top-right under the button. Hidden entirely when no zones on this map. `wireZonesDropdown` (in `map-tab.ts`) handles open/close + outside-click + Escape close.

**Chip rendering** (`renderChipStrip` in `map-tab-zones.ts`):
- Shape glyph: `hexagon` for polygon, `show_chart` for line — resolved via `getZoneShape(zone)` (ZD6), NOT direct supertype read.
- Color dot: small filled circle showing `atlas_color ?? '#22d3ee'`.
- Name: flexes to fill row width.
- Trash icon (ZD2) for delete, hover-revealed. Click → confirm → `store.deleteZone(id)` → syncZones drops the polygon from canvas immediately (ZD2 also fixed a stale-overlay bug where deleted zones lingered until reload).
- Click chip → selectedElementId = zone.id, navigates to element-detail. sidebarMode is left alone — route change drives `sidebar.syncModeFromRoute` as the single source.
- Right-click → context menu: Rename, Delete.

DESIGN_MAPS.md §13 should be updated to match — the chip-strip docking convention is dropped.

Filter: only zones returned by `listZonesOnMap(activeMapId, markers, zones)`. Re-derived on every elements change.

### 4.6 The date bar: zones as of a date (1.40.0)

A border that moves is several Zones, one per era, each with its own `start_date`/`end_date`, chained by `linked_zones` (date-keyed map layers, the cartography layer in place of Zoner). The map shows each zone as of one date. No schema change: Marker and Pin carry no dates. A pin shows by its element's dates (1.50, below), so every pin of one element shows at the same dates: a city that moves is a dated Zone per era, or a Location per era, each with its own pin.

- **The rule** (`src/core/zone-dates.ts`, pure, conv. 143): a zone draws at d when `start <= d` (or no start) and `d < end` (or no end): half-open, so two eras meeting at a date never both draw there (the charts' `rangeVsNow` agrees at the end; at the start it calls a span beginning at the now "future", a seam for its forward half). It was ruled for every dated type (2026-10-15, the schema roadmap §3), and Windrose reads it the same way. A zone whose end is not after its start shows at its start only. A zone with no dates always shows. Dates parse through `parseTemporalValue`, the charts' one parse.
- **The bar** (`src/tabs/right/map-date-bar.ts`): along the bottom of the canvas, only while a zone or a pinned element on this map is dated. Row one is the date in the world's calendar (the active lens, as the charts and the element page resolve it; its tooltip says how many zones and pins show); row two is the slider (over every zone date and pinned element's date on the map, widened to the now), Now and All dates. While it shows, the zoom control rises above it (`atlas-map-has-datebar`). Canvas chrome: the dark chip in both themes (conv. 90).
- **The choice** is per map tab, session-only, like the zone panel's eyes (`entry.zoneDate`): Now by default, which follows `World.time_current` when the charts move it (map-tab's subscribe keys on it); with no now, Now reads as All dates and the button hides. The slider sets a date; nothing is written anywhere.
- **What the date hides** is not drawn, not listed in the zone panel, and takes no pointer. One test serves all three: `zoneShownOnMap(entry, zone)` (`map-date-bar.ts`), which also keeps the SELECTED zone shown at any date, so its page's Edit shape and show-on-map never land on nothing. The panel groups kinds from every zone on the map and then narrows each kind to the date, so a kind's key (its eye, colour, tune) never changes with the date (a release gate found that grouping the date's zones alone split roles differently, and the eye hid nothing). A date that hides every zone keeps the panel open with one line saying so. The slider runs `refreshZoneDates`, visibility only: a full `syncZones` per frame reset every label and the density pass flickered them. Pointer: `ZoneOverlay.applyStyle` sets `pointer-events: none` on a hidden zone's paths, which also fixed the eye's hidden kinds and the layer toggle (both drew at opacity 0 and still took clicks, so an earlier era lying over the one on show stole its click). A kind's verbs (its colour, writing it into zones) still reach every member.
- **Pins by their element's dates** (1.50, Titus's Q11, 2026-10-16): a pin carries no dates, so it shows by its element's span, read per type from the charts' `TEMPORAL_TYPE_FIELDS` (a Character from its birth on, a Location or an Institution from its founding, an Event from its start to its end, a Title from its grant to its revoke), half-open as a zone. A Narrative's dates say when it was told, not when it happened, so its pin always shows and never widens the bar. An element with no date fields, or not loaded, always shows; the selected pin, or the pin of the selected element, always shows. What the date hides is taken off the map like a hidden chip type; the chip strip keeps every type and counts what the date shows. The bar shows while a zone or a pinned element is dated; its tooltip counts both ("2 of 4 zones and 3 of 5 pins show"); the world's now moving re-syncs the pins too. The date is visibility only: a hidden pin's marker stays built (`setPinVisibility`), so a drag never rebuilds icons or labels, and the icons' scale reads every pin the chips show, whatever the date. A pin the person just placed (New pin, a drop) or located (the sidebar's on-map badge, the element header's pin button) shows whatever the date until the date is moved again (`revealOnMap`), so neither lands on nothing. An Event with a start and no end shows from its start on, by the standard's rule (a missing date is an open side), where the charts draw it as a moment; ghost pins and an element's date typos (the charts' one parse) are as the charts have them.
- **Not here yet**: a date shared across maps, the bar remembered across a reload (a remount mid-session, such as a new map image, starts from Now again). The sidebar's "on this map" badge and the Pages room's map block read every zone and pin, whatever the map tab's date: the date is a view of the map tab, not of the world.

---

## 5. Atlas-extension visual fields

> **Corrected**: under v2 these three fields are in `ATLAS_WIRE_EXTENSION_FIELDS` and RIDE THE WIRE (the section header in the zone page said "Local only" from the v1 era until then; it says "Synced" now). The paragraph below is the v1 description, kept as history.

Zones support three atlas-extension fields, stored on disk in the element JSON but stripped from API push by the adapter (must be added to `ATLAS_LOCAL_EXTENSION_FIELDS` in `core/constants.ts`):

| Field | Type | Default | Meaning |
|---|---|---|---|
| `atlas_color` | string (hex) | `'#22d3ee'` | Zone outline + fill color |
| `atlas_opacity` | number 0–1 | `0.4` | Zone fill opacity |
| `atlas_label_visible` | boolean | `false` | Zone name renders as label on canvas |

These are stored on the Zone element itself (single source of truth per zone), folder-only. Multiple atlas instances accessing the same api-linked world each maintain their own per-zone visuals — like image_media_id today.

Map-wide defaults (DESIGN_MAPS.md §11 visual settings popover): `zone_fill_opacity`, `zone_labels` ('auto'|'always'|'hover'|'never'), **`zone_label_position` ('below'|'center', default 'below')**. A zone's `atlas_opacity` overrides the map default; if unset, map default applies. Same pattern as pin label threshold. `zone_label_position` 'below' anchors the label at the zone's bottom-centre (bounding-box max-y) so it hangs off the shape instead of sitting on the fill/markers (`ZoneOverlay.labelAnchorFor`/`bottomCenter`); it's a view pref only (never on the element).

### 5b. World styles: rules per kind

Born on Sikelia: 113 rivers, 192 routes and 14 chorai in one cyan, no legend. **A world style rule attaches a visual to a KIND** (a `(type, supertype, subtype)` taxonomy value) and the world carries it: `.atlas/styles.json` (`core/world-styles.ts`, `FolderStore.readStyles/writeStyles`, `state.styles`, loaded at world activation after the elements). Tool-private per the Folder Format ruling on `.<tool>/`, beside charts/tombstones/sync-state; travels with the folder and its git. Not localStorage (it is the world's, not the browser's), not per map.

```json
{ "version": 1, "rules": [
  { "type": "zone", "supertype": "Line", "subtype": "River", "color": "#3b82f6", "weight": 3, "label_priority": true },
  { "type": "zone", "supertype": "Line", "subtype": "Route", "color": "#a3a3a3", "weight": 1, "dash": "dashed" },
  { "type": "zone", "supertype": "Polygon", "subtype": "Chora", "color": "#f59e0b", "fill_opacity": 0.25 }
] }
```

- **The swatch's picker** is atlas's own (`ui/colour-popover.ts`): fourteen presets that commit on click, a hex field that commits on Apply/Enter, Cancel/Escape/outside-click dismiss. Not the native `<input type=color>` dialog, which commits on every drag, cannot be styled, and painted a stray white box under the swatch. The zone page's per-zone colour keeps the native input (an override for one zone is a different gesture).
- **Keys**: a rule names a `supertype`, a `subtype`, or both (then both must match), and optionally a zone `role` (the schema's "operational function or intent"; the role row's rule also names the kind it was made under). Taxonomy and role are user text: matched trimmed and case-insensitively. A rule with none is never stored. `ruleKey` gains the role only when set, so keys from before roles are unchanged.
- **Resolution per field**: the zone's own `atlas_color`/`atlas_opacity` > the role rule > the subtype rule > the supertype rule > the map default. An atlas older than 1.9 reads a role rule as a plain rule of its kind (it drops the unknown key): harmless to draw, but an edit there would overwrite it. `resolveStyle(rules, el)` is the one reader; `syncZones` feeds the result into `ZoneShape` (`color`, `opacity`, `weight`, `dash`), and `ZoneOverlay.applyStyle` draws it (selected/hovered add one to the rest weight; edit mode's dash wins over the kind's).
- **Fields**: `color` (stroke + fill; also the taxonomy swatch for ANY type), `fill_opacity`, `weight`, `dash` ('solid'|'dashed'|'dotted'), `label_priority` (the density layer ranks these kinds' labels with the pins instead of after every pin, DESIGN_MAPS §11).
- **Where it shows beyond the map**: the taxonomy value lights up wherever `reservedValueHint` marks atlas's own reserved values: a swatch beside the field label in element detail (`styleValueHint`) and on sidebar rows (`styleRowHint`). The zone page's visuals section shows the inherited colour in the picker and says where it came from ("Colour from the world style for Line · River"), with "Use the kind's colour" to clear an own override (`atlas_color: null`).
- **Write into zones**: the tune form's button materialises the kind's colour into every member's `atlas_color`, for tools that read the wire and know nothing of `styles.json`.
- **Not in the rule**: label position, hover mode, the map's own defaults (those stay per-map view prefs, §11).
- **On a styled map** (1.53, DESIGN_MAPS §15), a zone whose subtype names a kind draws in the style's treatment, which wins over its own colour and the world style; the rest keep this resolution.

---

## 6. Cascade rules

Atomic operations from the user perspective, executed inside FolderStore.deleteElement's cascade logic (already present per `findDependents`).

### 6.1 Delete map

1. Tombstone every Pin with `map_id === deletedMapId`.
2. Tombstone every Marker with `map_id === deletedMapId`. (Markers carry the map relationship, not zones.)
3. **Zones are NOT cascaded.** They are pure metadata. A zone whose only markers were on the deleted map is "orphaned" — it has no spatial existence anywhere — but the metadata persists. The user may re-acquire geometry by adding new markers on another map.
4. Tombstone the Map itself.

The orphan-zone state is detected at render time: if `listMarkers({zone}).length === 0`, the zone has no geometry. It still appears in the elements list (as a non-spatial conceptual element) and in `selectedElementId` flows. It just doesn't appear on any map's chip strip.

### 6.2 Delete zone

1. Tombstone every Marker with `zone_id === deletedZoneId`. (Markers without a zone become free markers — usually we never have these; zones are the primary owner of markers.)
2. Tombstone the Zone itself.

### 6.3 Delete marker

Leaf operation. No cascade. The marker disappears from its zone's geometry. If the zone drops below minimum markers, the zone becomes degenerate but is NOT auto-deleted (user might be mid-edit; explicit delete-zone is the gesture for removing zones).

### 6.4 Existing FolderStore.findDependents

`folder-store-fs.ts:271+` currently special-cases pin/zone/marker as leaf types. With F0's removal of `Zone.map_id`, the existing logic that finds "zones on a deleted map by Zone.map_id field" must change to "zones reached transitively through markers." Actually re-examining: the cascade for delete-map should not return zones at all (per §6.1 above). The dependents-for-map are pins and markers only. F0 strips zone-finding from the map-delete path. Tests get updated.

---

## 7. Hit testing

### 7.1 Polygons

Click directly on the polygon fill area. Leaflet handles it natively. The polygon's `interactive: true` (default) plus a click handler on the layer.

### 7.2 Lines

Lines are 1-3px wide visually but the click target needs to be ~20px wide for usability. Implementation (per zoner pattern, port-adapted): for each line zone, render TWO polylines:
- The visible one (weight=2, color=atlas_color, opacity=0.9)
- An invisible hit-overlay (weight=20, opacity=0, with click handler)

The hit-overlay's click handler delegates to the visible line's selection logic. Both share the same `zoneId` data attribute. CSS cursor on the hit-overlay is `pointer` to signal interactivity.

### 7.3 Markers (during edit)

Marker handles are leaflet markers with their own click + drag + right-click handlers. Standard Leaflet event model.

### 7.4 Click priority during draw/edit

While `ui.zoneDrafting` is set: canvas clicks go to placement, NOT to existing zone selection. While `ui.zoneEditing` is set: clicks on the canvas (away from handles) do nothing (could be reserved for "Done" or just ignored); clicks on handles go to drag/delete.

---

## 8. Sync semantics

Zones and markers sync through the standard SyncEngine push/pull paths (no zone-specific logic in sync). One gotcha that F2 addresses:

### 8.0 Marker `order` field — write-allowed since 2026-05-16

**Status: shipped.** Anchor deployed the server migration adding `order` to the marker write validator on 2026-05-16. Atlas sends `order` on both CREATE and PATCH; server stores it; pulls return it. Adapter passes it through (it's a plain number — no relation handling needed).

Atlas's vertex visuals (read-only dots + edit handles + draft markers) all display 1-indexed order numbers inside the cyan circles, driven directly by the disk `order` field. Multi-machine sync of the same zone is now order-stable — both atlas instances pulling from the same server see the same explicit order, polygons reconstruct identically.

Earlier chronology (kept as a lesson):
- S1: stripped `order` after first 422 from live OW.
- S9: removed the strip thinking the server accepted it (Titus saw the field on the schema page).
- S9 follow-up: live OW 422'd again → re-stripped.
- S9 final: messaged Anchor; Anchor deployed the missing write-side migration; verified the push works without the strip → strip dropped permanently.

The takeaway for future server-schema-lag triage: the SDK and read-side schema can both declare a field that the write validator hasn't been deployed for. Trust the live 4xx, but also raise it to Anchor — usually a fast server fix is the right answer rather than a long-lived atlas-side workaround.

`SERVER_UNKNOWN_FIELDS_BY_TYPE` in `ow-client-adapter.ts` is now empty. The hook stays as the established pattern for future cases.

### 8.1 Marker SDK adapter — bypass NOT required (verified in F2)

Initial design assumption was that markers would need the same `prepareRelations` bypass as pins. Investigation in F2 showed otherwise.

**Why pin needs the bypass**: pin's `FIELD_SCHEMA` literally names the foreign-key field `element_id` (single_link). prepareRelations sees that name in the schema, matches it against the body, and re-suffixes → `element_id_id`. The server rejects.

**Why marker doesn't**: marker's `FIELD_SCHEMA` uses BARE relation names — `map` (single_link → map) and `zone` (single_link → zone). Atlas's marker disk shape uses wire-shape (`map_id`, `zone_id`) per the consistent spatial-element pattern. When prepareRelations processes a marker body, it looks up `map_id` and `zone_id` in the schema — neither exists (only `map` and `zone` do) — so it leaves both keys untouched. The server receives `{map_id, zone_id, x, y, order}` and is happy.

**Why zone doesn't**: zone's relations are all bare-name multi_link arrays (`phenomena`, `linked_zones`, `populations`, `titles`, `principles`). prepareRelations correctly converts each to its `_ids` wire form. No bypass needed.

**Defense encoded in fakes** (Convention #20): FakeOwApiClient and statefulOwHandlers reject any pin or marker write body containing `*_id_id` / `*_ids_ids` keys. If a future refactor accidentally routes a marker through prepareRelations-with-bare-names (which WOULD double-suffix), the regression fails its tests immediately.

Was verified by the v1 adapter's marker suite, deleted with that adapter in the 2026-07-12 v2 port (this section is v1 history: the sync path no longer uses `prepareRelations`). Today the marker rename is locked by `tests/integration/ow-v2-client-adapter.test.ts` ("marker map_id/zone_id land as bare map/zone").

### 8.2 Read-side unwrap

SDK returns Marker with `{map: {id, name}, zone: {id, name}, x, y, ...}`. The adapter's `adaptRecord` already unwraps both via `unwrapId` (Convention #5 — SDK-shape-agnostic). On disk we get `map_id` and `zone_id`. Verified during F2 with a roundtrip test.

### 8.3 Atlas-extension fields stripped on push

Per §5: `atlas_color`, `atlas_opacity`, `atlas_label_visible` are added to `ATLAS_LOCAL_EXTENSION_FIELDS` so the adapter's `toWireShape` drops them. No code change beyond constants.ts. *(v1 behaviour. Under v2 these three are in `ATLAS_WIRE_EXTENSION_FIELDS` and are SENT, not dropped — see the correction in §5.)*

### 8.4 Atomic batched creates (drawing finish)

A drawing finish creates 1 Zone + N Markers in quick succession. The SyncEngine's `pushPhase` already topologically sorts the never-synced batch (Convention #23) so Markers (which reference Zone via zone_id) push AFTER their zone. No new logic needed; the existing topo-sort handles it.

---

## 9. Test world fixtures

Three OW worlds covering the geometric scenarios. Created via API or manually after F0 lands.

### World D — Simple polygons

```
Maps:
  Region Overview    (image, 2000×2000)

Zones:
  Forest             supertype=polygon
  Lake               supertype=polygon
  Mountain Pass      supertype=line

Markers:
  forest:    (200,200), (600,200), (600,600), (200,600)   — square forest
  lake:      (1000,1000), (1100,950), (1200,1000), (1150,1100), (1050,1100)
  mountains: (50,50), (1900,1900)                          — diagonal line
```

Expected: All three zones render on Region Overview. Forest is a clean square (4 markers, polygon, closed). Lake is a polygon with 5 points (pentagon-ish). Mountain Pass is a 2-point line.

### World E — Multi-map zone

Tests zones spanning maps.

```
Maps:
  North Map
  South Map

Zones:
  Trade Route        supertype=line

Markers:
  trade-route: order=0 (50,50) map=North
               order=1 (500,500) map=North
               order=2 (50,50) map=South
               order=3 (500,500) map=South
```

Expected: Trade Route appears on BOTH maps (in each chip strip). On each map, the line has 2 markers. listZonesOnMap('North') and listZonesOnMap('South') both return Trade Route.

### World F — Orphan + degenerate

Tests edge cases.

```
Maps:
  Active Map

Zones:
  Lonely Zone        supertype=polygon       (no markers anywhere — orphan from creation)
  Half-Drawn         supertype=polygon       (only 1 marker — degenerate)
  Empty Line         supertype=line          (0 markers)

Markers:
  half-drawn: order=0 (100,100) map=Active
```

Expected: Active Map's chip strip shows only Half-Drawn (the one with a marker). Lonely Zone and Empty Line appear in the elements list / referenced-by panels but not on any map. Half-Drawn renders as a single dot on canvas. No crashes.

### Fixture format

Zone worlds d, e and f as JSON fixtures — same pattern as the map-worlds fixtures. Importable into unit tests and an API-population path.

---

## 10. Out of scope

For v1. Parked for later consideration.

- **Zone templates** (user-defined preset shape+supertype+subtype+visuals). Defer; build base UX first; revisit once usage data informs.
- **Customizable supertype/subtype registry** across all element types (Construct-as-registry pattern). Bigger thought, separate design pass.
- **Per-pin color**. Skipped per Titus.
- **Circle/ellipse zones**. No OW schema support; not in v1.
- **Multi-select zones / box-select / bulk operations**. Defer.
- **Undo/redo at session level**. HistoryManager exists per edit-mode session; global undo across edits is a separate concern.
- **Copy zone between maps** (transplant). Future.
- **Snap-to-existing-vertex** (ctrl+hover to snap onto another marker). Defer.
- **Map subtype filtering on zones** (show only "road" subtype). Filter chips on zone strip. Defer.
- **Cross-map zone visualization aggregation**. A zone spanning maps currently shows independently on each; no consolidated "zone X spans maps A and B" view. Defer.
- **Zone z-index ordering** (which zone renders on top when overlapping). Use a stable per-zone `atlas_z_order` extension field later. v1: insertion order via Leaflet's layer ordering.

---

## 12. Sign-off

This doc is the source of truth for the zone subsystem foundation. Bouts execute against it. If a decision proves wrong during implementation, the doc gets updated FIRST and the code follows — never the reverse (per the maps doc's doc-first discipline).

Companion files:
- the JSON zone fixtures (created in F1/F3; §9)

When all bouts ship, this doc transitions from "active design" to "reference."
