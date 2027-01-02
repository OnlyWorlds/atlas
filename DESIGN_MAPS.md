# Atlas — Maps Subsystem Design

**Version**: 1.1 (2026-05-18) — foundation design.
**Status**: All M1-M7 + N1/N2/MR + L0/S/MW/NPM bouts shipped. XR (ghost pins) **shipped** — see §3.8 (`src/tabs/right/ghost-pins.ts`) (corrected 2026-07-22; an earlier "dropped" line was stale).
**Supersedes**: the "Map Images in API Mode" section in `DESIGN.md` (image precedence has changed — `image_url` now wins).
**Scope**: The map subsystem — domain model, tree organization, UI surfaces, image sources, test fixtures, and the deferred-work pile. Does not cover pin styling (a later pass), zone semantics beyond deferral notes, or marker work.

---

## Why this doc exists

The map subsystem touches four schema relations (`parent_map`, `location`, `hierarchy`, pin-element-link), the Location hierarchy that Maps optionally anchor to, and a UI tree view that has to merge two organizing principles cleanly. Cramming that into `DESIGN.md` would dilute its architectural focus. This file is the stable reference for everything maps; `DESIGN.md` keeps a one-paragraph pointer.

The same pattern fits future subsystems (`DESIGN_TIMELINES.md`, `DESIGN_WRITING.md`) as they reach foundation-design weight.

---

## Table of contents

1. [Domain model](#1-domain-model)
2. [Tree-build algorithm](#2-tree-build-algorithm)
3. [UI surfaces](#3-ui-surfaces)
4. [Image source rules](#4-image-source-rules)
5. [Tab state across world switches](#5-tab-state-across-world-switches)
6. [Test world fixtures](#6-test-world-fixtures)
7. [Schema-updates pile](#7-schema-updates-pile)
8. [Open extensions](#8-open-extensions)
9. [Out of scope](#9-out-of-scope)

(Section numbers §10/§10b/§10c — the original bout sequence — are vacant. Renumbering would break ~25 cross-references in `src/`; numbering retained for stability.)

11. [Map visual settings](#11-map-visual-settings-per-map-prefs-popover)
12. [Canvas toolbar](#12-canvas-toolbar-always-visible-above-the-leaflet-canvas)
13. [Zone chip strip → toolbar dropdown](#13-zone-chip-strip--toolbar-dropdown-revised-zc9)
15. [Map styles: a map drawn from its own zones](#15-map-styles-a-map-drawn-from-its-own-zones-153)

---

## 1. Domain model

### 1.1 Map fields and their meaning

Atlas uses these OW Map schema fields (confirmed in SDK `index.d.ts:528-536, 1900-1926`):

| Field | Source | Atlas semantic |
|---|---|---|
| `id`, `name`, `description`, `supertype`, `subtype` | BaseElement | standard |
| `image_url` | BaseElement | **canonical** image. If set, displayed. Pushed to API. |
| `width`, `height`, `depth` | Map | canvas dimensions (depth reserved, unused) |
| `background_color` | Map | fallback canvas color; atlas auto-extracts edge color from image too |
| `hierarchy` | Map | **sibling ordering only** — see §1.3 |
| `parent_map` | Map | "this map is geographically within the parent's bounds" — see §1.2 |
| `location` | Map | "this map is OF this place" — see §1.2 |

Atlas-extension fields (stored on disk, not pushed to API):

| Field | Purpose |
|---|---|
| `image_media_id` | Reference to a local media item (the local-image fallback) |

### 1.2 The two linking relations

A map can have `parent_map`, `location`, both, or neither.

**`parent_map`** — explicit nesting. Means "this map is geographically within the parent map's boundaries." Example: a Castle Interior map's parent_map is the City map. Not a zoom — different content, different scale, but the castle is geographically inside the city. Renders as direct nesting in the tree.

**`location`** — anchors a map to a Location element. Means "this map is OF this place." Example: the Eldoria City map has `location = Eldoria` (a Location element). The map doesn't claim to BE Eldoria — it's the map artifact representing Eldoria.

**When both are present, `parent_map` wins for tree placement.** Location still appears as a chip on the map row (informational), but the explicit parent_map link controls where the map sits in the tree. This lets a user override the inferred placement when needed.

**When only `location` is present, tree placement is INFERRED** from the Location's parent chain — see §2.

### 1.3 Hierarchy is sibling order — nothing else

`hierarchy` is a number on each map. Its only meaning: ordering among siblings.

The standard's sentence (Map.hierarchy, serial 124) names the groups the number orders: the maps with the same `parent_map`; without one, the maps of the same `location`; without either, the maps of the world itself. The tree is a display that also places maps by inference (§2), so since 1.124.1 every sibling list is cut into those groups first and the number orders inside each (`sortRecursively`, `src/tabs/right/map-tree.ts`):

- **Under a map**: the maps whose `parent_map` is that map, then the maps placed there by location, one set per location (sets ordered by the location's name).
- **At the top of the list**: the world's own maps (neither field), then located maps that found no map up their chain, one set per location, then maps whose `parent_map` is missing or loops, one set per `parent_map`.
- **Inside a set**: ascending `hierarchy` (absent or not a finite number reads 0), then the name, then the id by code point. Before 1.124.1 one sort by `hierarchy` mixed the groups, so an inferred floor map could stand between a region's own children.
- **Picking one map among an element's maps** (the top-bar cluster, §3.5; the submap door, §3.6) takes the deepest map in the `parent_map` tree first, then the lowest `hierarchy`, then the name, then the id by code point (`mapPickOrder`, `src/tabs/right/auto-open-map.ts`, 1.124.0). A chain that cycles or names a map not in the world counts its depth up to the break. Before 1.124.0 the highest `hierarchy` came first, which read the number as depth.

There is no absolute-scale semantic ("hierarchy 0 = multiverse, 1 = universe..."). That convention emerges naturally from a properly-nested parent_map tree without atlas enforcing field meaning. Users who want explicit scale-tagging can use `supertype`/`subtype` on the map.

The legacy maptool's mixed semantics (scale magnitude AND ordering) collapse into one rule here. Schema description update is queued — see §7.

### 1.4 Pins and zones

**Pins target locations and other content elements only — NOT maps.** Schema permits pin-to-map; atlas UI does not encourage or surface it. Click-through behavior (§3.6) opens a Location's primary map when relevant — no need for direct map-pins.

**Zones currently target only the map they're drawn on** (`Zone.map`). No `target_map` field exists on Zone in the SDK. We considered using zones as "this region IS sub-map X" but **defer** that decision until after the map foundation ships — see §8.

### 1.5 What atlas infers, what the user sets

**Principle: minimize user setup.** Most maps should be creatable with name + location + image. Atlas infers placement from there.

Required at create time:
- `name` (string)

Optional, common:
- `location` (single-link picker)
- `image_url` (text)
- `image_media_id` (file upload, atlas-local)

Advanced (collapsed by default in create modal):
- `parent_map` (override the inferred placement)
- `hierarchy` (only matters when 2+ siblings exist)
- `width`, `height`, `background_color`

---

## 2. Tree-build algorithm

The maps tab renders ONE unified tree built from maps + locations.

**Inputs**:
- `maps: Map[]` — all maps in the world
- `locations: Location[]` — all locations in the world (needed for parent chain walking)

**Output**: `TreeNode[]` where `TreeNode = { map, children: TreeNode[] }`. Tree is ordered.

**Algorithm**:

```
function buildMapTree(maps, locations):
    # Phase 1: explicit parent_map edges
    nodes = {}
    for each map m in maps:
        nodes[m.id] = { map: m, children: [] }

    roots = []
    for each map m in maps:
        if m.parent_map and nodes[m.parent_map]:
            nodes[m.parent_map].children.append(nodes[m.id])
        else if m.parent_map and NOT nodes[m.parent_map]:
            # dangling parent_map — treat as root, attach a "broken link" warning
            roots.append(nodes[m.id])
        else:
            roots.append(nodes[m.id])

    # Phase 2: location-inferred placement
    # Loc-bound maps without explicit parent_map can be slotted under
    # the nearest ancestor-location's map.
    for each node in roots (snapshot before mutation):
        m = node.map
        if m.parent_map:
            continue                               # already placed
        if not m.location:
            continue                               # truly orphan
        inferredParent = findInferredParent(m, maps, locations)
        if inferredParent and inferredParent != m.id:
            nodes[inferredParent].children.append(node)
            roots.remove(node)
        # else: stay at root with location chip (orphan loc-bound — §2.2)

    # Phase 3: sort siblings within every group
    sortRecursively(roots)
    for each node in nodes:
        sortRecursively(node.children)

    return roots


function findInferredParent(m, maps, locations):
    # Walk Location.parent_location chain from m.location upward.
    # The first ancestor location that has any map (by Map.location)
    # supplies that map as inferred parent_map.
    locId = m.location
    while locId:
        loc = locations.find(id == locId)
        if not loc: break
        locId = loc.parent_location
        if locId:
            ancestorMap = maps.find(m2 => m2.location == locId)
            if ancestorMap:
                return ancestorMap.id
    return null


function sortRecursively(siblings):
    cut siblings into the standard's groups (§1 "hierarchy"), in group order
    inside each group: ascending hierarchy (default 0), then name, then id
```

**Properties**:
- Pure function. Given the same inputs, same output. Unit-testable.
- Stable: idempotent across calls.
- Handles cycles defensively (a future hazard if `parent_map` ever forms a loop — see §2.3).
- Dangling `parent_map` (points to a deleted map) doesn't crash; the map surfaces at root with a warning chip.

### 2.1 Worked examples

**World A — pure parent_map** (no locations):

```
Multiverse (hierarchy=0)
├── Universe Alpha (parent_map=Multiverse, hierarchy=0)
│   └── Continent Aurora (parent_map=Universe Alpha)
│       └── Eldoria City (parent_map=Continent Aurora)
│           └── Castle Interior (parent_map=Eldoria City)
└── Universe Beta (parent_map=Multiverse, hierarchy=1)
    └── ... (similar chain)
```

**World B — pure location-based** (no parent_map set):

```
Locations: Country → Province → City → District → Building (parent chain)
Maps: Country Map (location=Country), City Map (location=City), Building Map (location=Building)

Tree (via inference):
Country Map [location=Country]
├── City Map [location=City]     (inferred: City's parent_location chain hits Country)
│   └── Building Map [location=Building]   (inferred: chain Building→District→City)
```

Province and District have no maps; tree-build hops over them transparently.

**World C — messy mix** (orphan loc-bound, multi-map locations, explicit override):

```
Maps:
- World Overview (no location, no parent_map)
- Eldoria City (location=Eldoria, no parent_map; Eldoria.parent_location=Aurora; Aurora has no map; Aurora.parent_location=null)
- Castle Floor 1 (location=Castle, no parent_map; Castle.parent_location=Eldoria)
- Castle Floor 2 (location=Castle, hierarchy=1)
- Throne Room (location=Castle, hierarchy=2)
- Unrelated Tavern Interior (no location, parent_map=Eldoria City)    # explicit override

Tree:
World Overview
Eldoria City [location chip: Eldoria]
├── Castle Floor 1 [location chip: Castle]
├── Castle Floor 2 [location chip: Castle]
├── Throne Room [location chip: Castle]
└── Unrelated Tavern Interior     # explicit parent_map override
```

Eldoria City surfaces at root because Aurora (its location's parent) has no map. The location chip carries the placement signal. The three Castle maps are siblings under Eldoria City (inferred via chain Castle → Eldoria), sorted by hierarchy.

### 2.2 Orphan loc-bound maps

A "loc-bound" map whose location's ancestor chain has no map ends up at root with a location chip. No "uncategorized" section. The chip is enough — it signals "this map is anchored to a place, just doesn't fit anyone else's tree yet."

### 2.3 Cycle defense

If `parent_map` ever forms a loop (A → B → A), build with a visited-set short-circuit: when assembling Phase 1 edges, detect when assigning a node would create a cycle and surface those maps at root with a "broken parent_map" warning chip. Better to render imperfectly than crash.

---

## 3. UI surfaces

### 3.1 Map index tab

The first tab in the right pane (pinned). Renders the tree from §2.

Row shape (per map):

```
[icon] [hierarchy depth indent] [name] [location chip if loc-bound] [pin count badge if >0] [image badge if has image]
                                                                                              [delete on hover]
```

Click row → open or focus the map's tab.
Collapse/expand affordance per node with children (saved per-world in registry).
Sort: tree-imposed; no user-controlled re-sort in v1.

Header: `Maps` title + `+ New map` button (same as today).

Empty state: same as today — guidance to create the first map.

### 3.2 Map create modal — simplified

Today's modal collects name, location, image_url, image_file. The new modal collects:

```
Name *                  [_____________]
Location (optional)     [+ pick location]
Image URL (optional)    [https://___]
Local image (optional)  [Choose file]
                        ⓘ Used as fallback when URL is empty. Stored locally only.

[advanced ▾]
  Parent map (override)   [+ pick map]
  Hierarchy (sibling order)  [____]
  Background color           [____]

[Cancel]  [Create]
```

**A file is written one way** (`src/ui/map-picture.ts`, for this form and for Home's "Bring a picture"): its size is read first, and a file that is no picture makes nothing and says so; the picture is put into the world, then the Map names it in one create or update, under an id chosen beforehand, so there is never a Map whose picture failed. The same file tried again after a failure makes no second Map and no second copy of the picture. A drawing in lines (SVG) with no size of its own takes the 2000 square: browsers make up a size for it, each its own.

Advanced section is collapsed by default. The hint text under "Local image" updates dynamically — if URL has text, the hint becomes a warning chip: *"URL is set — local image will be stored but the URL will display."*

### 3.3 Map detail / settings

When a map is the selected element, the middle pane shows the standard element-detail editor (works today). All map fields edit-in-place via the schema-driven editor. The map's tab on the right shows the canvas.

### 3.4 Lock toggle — REMOVED

Lock semantics existed to suppress pin-click auto-open. Auto-open itself was removed earlier (both sidebar-click and pin-click paths). With auto-open gone, lock had no observable behavior to gate, so the icon, the single-locked-at-a-time logic, and the per-tab `locked` field have been deleted.

If auto-open returns later (e.g. as an opt-in setting), revive the lock model from git history. Until then: explicit clicks via the top-bar affordances in §3.5 are the only path to opening a map from an element, and locking has nothing to constrain.

### 3.5 Map affordances in element-detail top bar (revised)

The v1.0 inline "map presence" widget at the BOTTOM of the element-detail body was implemented in M7. Smoke testing showed it was buried — visible but easy to miss, and the visual weight felt wrong for what is core navigation. Replacement: **fold map and pin affordances into the element-detail top bar**, the existing icon row that currently carries save/trash/create-pin.

**Revised layout (reading left → right):**

For **Location elements**:
```
[map] [map] [map]  |  [pin] [pin] [pin]  |  [+ map]  [+ pin]  [save]  [trash]
   ↑ existing maps      ↑ existing pins      ↑ create   ↑ create
   anchored here        for this element     map        pin
   (cyan map icons,     (subtler, smaller    (solid,    (existing)
    click to open)      pin icons, click     same
                        opens map +          weight as
                        camera-pans to       create-pin)
                        pin)
```

For **non-Location elements** (Character, Object, etc.):
```
[pin] [pin] [pin]  |  [+ pin]  [save]  [trash]
   ↑ existing pins      ↑ create
   only                 pin
```

**Rules**:
- `[map]` icons render only for Locations. Click → open that map tab.
- `[pin]` icons render for ALL element types. Click → open the pin's map AND camera-pan to that pin's coords. Less visual weight than the create-pin button (smaller, muted-cyan).
- `[+ map]` button renders only for Locations. Click → opens MapCreateModal pre-filled with this location selected, and a suggested name like `Map of <Location Name>` (user editable).
- `[+ pin]` button retains existing behavior.
- When a Location has 0 maps AND 0 pins, the `[+ map]` button still renders (it's the affordance to start), but no existing-icon clusters render.
- Visual ordering invariant: existing affordances on the LEFT, create buttons in the MIDDLE, file/state actions (save / trash) anchored RIGHT.

**Maps Settings section** (new, in the existing Settings panel):
- Toggle: "Show map names alongside map icons in element header" — default OFF. When ON, each `[map]` icon in the top bar gets a small name label.
- Future toggles for atlas map behavior live here too (e.g. "auto-show characters at location on maps" once §8 lands).

**Inline body widget removed**: the M7 "Maps" section in the element-detail body is deleted. Top bar carries all map affordances.

**Why the redesign**: the top bar is where the user's eye lands after navigating to an element. Putting map navigation there makes it discoverable in-flow. The inline section was too easy to miss past a long body of fields.

### 3.6 Pin click-through and element selection (revised)

**A name is pressed like its pin** (1.136.0): the drawn names take no pointer events, so whatever lies under one keeps its press, hover and drag. A press that nothing more pressing wanted (a drawing, a zone's shape, a placement come first) asks which name it lies on: `pinNamedAt` (`Leaflet2DManager.ts`), then on the bare map `zoneNamedAt` (`ZoneOverlay.ts`). Over a zone only a pin's name counts, since a large zone's lettering may lie across a smaller zone.

**Auto-open is REMOVED entirely** (both sidebar-click and pin-click). Clicking an element anywhere in atlas — sidebar row, pin on a map, ghost pin, chip in element-detail — sets `selectedElementId` and navigates to the element-detail route. The right pane does NOT change unless the user explicitly clicks a `[map]` or `[pin]` affordance in the element-detail top bar (§3.5).

Rationale: smoke showed that auto-opening the right pane on element selection was disorienting — users wanted to read element details, not have their map view jump around. Making "open this element's map" an explicit gesture (§3.5 cluster click) keeps the right pane stable until the user asks for a change.

Pin-click flow today:
1. User clicks a pin on a map → `selectedElementId` patched, route changes to `#/w/<id>/element/<eid>` (or `#/w/<id>/map/<mid>/element/<eid>` if a map tab is active).
2. Middle pane re-renders to element-detail.
3. Right pane stays put.

To navigate the user TO a map, see §3.5 (top-bar `[map]` / `[pin]` clusters).

**Into a submap and back up** (1.25, Titus's ask; `src/tabs/right/map-submap-door.ts`). The click still only selects. While the selected element is a Location with maps of its own (`map.location`, other than the map on screen) and has a pin on the visible map, a door floats above and right of that pin: "Open <map>", up to three, in `getAssociatedMaps` order. The pin's map badge (`hasLinkedSubMap`) says a door exists before the click. A map with a parent in the tree (explicit `parent_map`, else inferred, §2) heads its toolbar with "↑ <parent>". Both swap the CURRENT map tab in place (`swapMapTab`), so a walk down and back up keeps one tab; a target already open in another tab is focused. Guards: `tests/unit/map-submap-door.test.ts`, `tests/e2e/submap-door.spec.ts` (revert-checked red).

### 3.7 Right-click on map — place existing OR create new (planned)

Current behavior: right-click → opens element-create modal → new element + drops pin pointing at it. Renamed and extended to support **placing existing elements**:

**Modal name**: "New pin" (was "New element from map").

**Form** (same shape as ElementCreateModal):
- Name field (autofocus)
- Category ghost-autocomplete field (the existing type-input)
- Type grid

**Ghost-completion behavior**:
- As user types in the name field, scan elements of the currently-selected category whose name starts with the typed text.
- If a match exists: render a ghost suffix in the name field (mirroring the type-field ghost pattern).
- **TAB at end of typed input** accepts the ghost → name input shows full element name, button label flips `Create` → `Place`, a small chip near the modal title signals `placing existing · <category>`.
- **Multi-match tiebreaker**: prefer the element with the latest `local_updated_at`. (TAB-to-cycle deferred.)
- **Submit `Place`**: drops a pin pointing at the existing element. No element creation.
- **Submit `Create`** (default): creates new element AND drops pin. Current behavior.

**Category filter**: only matches within the currently-selected category. (Maps category is excluded entirely per §1.4 — pins don't target maps.)

---

### 3.8 Ghost pins — right-click pin to reveal related elements

**Concept**: a real pin marks "this element is here." A **ghost pin** is a translucent, computed-display marker showing "this OTHER element is also at this location." Ghosts are ephemeral — visual scaffolding for exploration, not stored data.

**Trigger**: right-click on a real (non-ghost) pin; on a touch screen, a finger held on it (read on an Android phone, 2026-12-22; Leaflet makes the same event on an iPhone).
- The pin's referenced element must itself have a `location` field set. If absent, toast: *"this pin's element has no location set — nothing to ghost."*
- Atlas looks up the pin's element's `location` → finds all elements (across the world) whose `location` field points at the same location, AND who don't already have a real pin on this map.
- For each candidate who doesn't stand on the map already (§3.8a), at this pin or another, spawn a ghost pin around the source pin (`ghostRadius`: 45 of the map's units, and on the screen never so small that ghosts lie on the pin or on each other; a half circle on the free side where somebody stands).
- If the same source pin is right-clicked again AND it currently has active ghosts → clear all ghosts spawned from this pin (toggle off).

**Eligible element types**: those with a `location: single_link → location` field in the SDK FIELD_SCHEMA. Verified at runtime; no hardcoded list. Currently (SDK 2.2.x): `character, creature, object`. `map` also has the field but is excluded since pins don't target maps (§1.4).

**Visual treatment**:
- Same canvas icon as real pins (via `pin-visuals.ts`), rendered at ~40% opacity.
- No name label by default. Hover reveals a tooltip with the element name + type.
- Visually distinct from real pins (translucent = "not committed").

**Interactions on a ghost pin**:
- **Left click**: selects the element (sets `selectedElementId`, navigates to element-detail in middle pane). Does NOT remove the ghost. Does NOT open another map.
- **Right click**: prunes just that single ghost from the cache. Other ghosts (from this source or others) remain.
- **Drag**: not supported. Ghosts are not placeable — they're a discovery affordance. Users who want a real pin at a specific spot use the existing pin-placement flow.

**Persistence**:
- In-memory per map tab. Stored as a module-level cache keyed by `mapId → { ghosts: Map<ghostId, {sourcePinId, elementId, x, y}> }`.
- Cleared automatically on: map tab close, world switch (`disposeAllMapTabs`), map element delete.
- A ghost goes when its element leaves the Location, and all of a pin's when that pin moves or goes (`dropStaleGhosts`).
- NOT persisted to disk, NOT synced to OW, NOT stored in localStorage. Reload = ghosts gone. Map tab close + reopen = ghosts gone.
- Multiple source pins can have their own ghost groups active simultaneously. Each source pin's group toggles independently.

**Spatial layout**: ghosts circle the source pin at fixed radius. For N candidates, angles = `(2π/N) * i` starting from due north (i.e. straight up from the source pin). If N is small (1-2), this leaves the layout sparse; if N is large (10+), ghosts cluster tightly but evenly. No collision avoidance against existing pins — ghosts overlap if they must (they're ephemeral; user can prune).

**Why no toggle in Settings or on map canvas**: the right-click gesture is itself the toggle. Adding a settings toggle would create two sources of truth ("default state" vs "current state per-tab") that would conflict. The simplest mental model: ghosts only exist while you're actively exploring; they appear when you ask, disappear when you don't.

**Edge cases**:
- Source pin's element has `location` set, but no OTHER elements share that location → toast: *"no other elements at this location."*
- Source pin's element has a `location` that points at a now-deleted Location → still works; we match by location id, not by location existence.
- The map's anchored location (`map.location`) is NOT auto-included as a ghost candidate — that's the map's own context, not a discovery.

**While one draws or places**, a held finger or a right-click opens nothing, on a Pin or beside one, and Pins and their names take no press: a stroke may begin on one (outside the tour).

### 3.8a Who stands at a Location's Pin, unasked (1.156.0)

**Why**: somebody ticks "is in Gela now" beside an open map and the map showed nothing, so they placed a second Pin by hand for something the world already knew. The promise: they tick, and he stands there, by that alone.

**Who** (`src/core/standing.ts`, pure): every Character and Creature whose `location` is a Location with a Pin on this map, and who has no Pin of their own here. What else can be somewhere stays with the right-click. Somebody made or moved on the Location's own page ("Who is here?", DESIGN_SHELL, 1.170.0) stands there by the same reading.
- **A Location is on a map by its Pin or by its Zone** (1.157.0, `src/core/on-map.ts`): one whose `zone` has a Marker on the map is on it. Home's "not on a map" and the strand's own question leave it alone, the list finds it, and its page opens the map at the Zone. Where it has no Pin on the map, whoever is there stands in the middle of the Zone (`spotsByZone`: inside its outline, whatever its shape) and is shown and hidden with it.
- In a small world (`SMALL_WORLD` and `countedElements`, the short page's own): all of them, always.
- In a larger one: only who came to a Location in this session while the map stood open, whatever wrote it. Told by comparing the elements before and after a change (`newlyPut`): a record a sync brought carries its server's stamp as its own and doesn't count, and neither does a change that moves more than six at once, which is an import. Whoever stood there when a world grew past small stays for the session.
- The last touched first, six at a Pin at most, then "+3": the same press as a right-click on the Pin.
- A type hidden by its chip, hidden Pins and the map's date hold for them as for Pins; one just put there shows whatever the date. Somebody with a Pin of their own that the date hides is not brought back by it: they stand nowhere on this map, and the Pin keeps its date.
- The date bar shows once the date hides one of them (`entry.standing`, `updateDateBar`), so nobody is gone after a reload with nothing to say why. A birth date alone brings no bar.
- Somebody proposed stands only where a hand here put them, and with the word. The right-click shows them all, with the word.

**How** (`src/tabs/right/standing-pins.ts`): a small icon in the type's colour and the name in the canvas ink on a dark chip (on a styled map, in ink on a slip of its paper), a button each, in a pane under every Pin and its name (z 590): neither is covered by them nor loses a press. A press opens the page; one that ends a drag moved the map; one while something is placed, drawn or shaped is the map's. A right-click on one is a right-click on the Pin. "+3" says pressed only while all three are shown (`ghostsShowAll`): where fewer names fit after a pan, the next press brings the others too. With names set to never or hover there is the icon alone.

**Where**: after the density pass (`entry.afterLabels`), the first of ten fixed places by the Pin that covers no Pin, no name and none of the map's controls, inside the map (`standingPlaces`, `chooseStanding`); by fewer of them and a larger count where all have none; one of them where the least is covered when even that has no room. Of the free places the first that lies on no drawn line (1.188.0): somebody put on an island stood over the harbor its maker had drawn with care. A line only decides between free places; on a crowded map it costs somebody their name once in a hundred times, through the next group's room. So they may change sides when the map moves, as names do, and the same view always draws the same.

**Never**: a write, a stored value, a change to a published page, the viewer or an export (none of them runs this code). On a large map where nobody was put anywhere the pass stops before it reads a Pin.

**Guards**: `tests/unit/standing.test.ts`, `tests/unit/standing-place.test.ts`, `tests/unit/standing-pins.test.ts` (the drawing, on a real Leaflet map), `tests/e2e/standing.spec.ts`.

### 3.8b What an empty map says (1.158.0)

A Map with no picture and nothing on it shows one quiet line in its middle: "Nothing here yet. Draw on it or put a Location here." (`src/tabs/right/map-empty-line.ts`), the toolbar's own two acts in words. It stands for whoever may change the Map, while nothing is drawn or placed there, and goes with the first press on the map, stroke or Pin; looked at anew, the map says it again. Never in the tour, the demo or a view-only world, and the page viewer doesn't run it. Guard: `tests/unit/map-empty-line.test.ts`.

### 3.9 The bar after something came onto the map (1.158.0)

`src/tabs/right/map-after-bar.ts`, in the drawing strip's place (DESIGN_ZONES §2.5). After a kept shape: "<name> is on the map.", from Home's door too, since what somebody draws there may be a forest; then Draw more, Open its page, ×. After a picture brought from Home: "The map is here."
- **The strand's Location** (`locationToPut`): where the world's strand holds one that is on no map, by a Pin or by its Zone (`isOnSomeMap`), and this person may change it, the bar begins with it. **Put The inn on it** arms the placement every Pin has. **It is The inn**, for an area just drawn and a Location with no Zone, writes that one link, compared inside the write. Where the area was kept under the Location's own name, trimmed and whatever its capitals, that comes first and Put moves behind it: the island just drawn is the island. Then the bar says "The inn is on the map.", and no toast says it as well.
- Armed from here, the placement is let go with the map, or when the window loses focus; let go without a press on the map, the bar that offered it stands again.
- **It goes** with the next press on the map or its drawing tools, when the map is left, or when what it speaks of is gone from the world, by whoever's hand. Moving and zooming the map is looking at it.
- In a pane under 520 px (under 620 where it offers a ground, §3.11 and §3.12) it has two rows: the first act, the ground and Draw more in sight, the rest behind ⋯ (`barActs`). A first act that does not fit whole beside them has a row of its own above (`fitFirst`, 1.160.0, read again at every resize); cut even there, its title says it whole. Only the question of §3.10 takes a row for each answer.

**Guards**: `tests/unit/zone-draw-by-hand.test.ts`, `tests/e2e/where-is-it.spec.ts`.

- **Begun from a Location's own card** (Draw its map on Home, 1.184.0): over "What is this?" stands "Keep it as Roggeplaat", lit until a letter is typed (then "Keep" is), one press that keeps the area under that name and makes it the Location's Zone, and nothing asks again (`of` in `startDrawing` and `showKeptBar`). Offered, never filled in: round an island the first shore is that Location, round an inn it is not. Begun from "Where is it all?" nothing offers the name, since a first shore round an inn is no inn, but a shore somebody gives the Location's own name is that Location, unasked (`unsaid`, 1.190.0: two newcomers read the lit "It is Eilersand" as a question they had just answered). Begun from anywhere else it asks as before.

### 3.10 What is The island? (1.159.0)

**Why**: two strangers drew the island round their inn, and on Home's Picture the two stood joined to nothing. What one draws is a Zone, an area that means something; a Pin inside its outline is only where two things are drawn. An island is somewhere one can stand, a Location, and its shore is what the Zone is good for. Only the person can say which of the two they drew.

**The question** (`src/core/area-question.ts`, pure; asked by `src/tabs/right/map-area-question.ts`): once a Location's Pin lies inside an area, the bar of §3.9 says "The inn is on the map. **What is The island?**" with two answers in the place of its acts, of one weight, each said whole.
- **Somewhere one can go. The inn is in it** writes a Location with the area's name and the area as its `zone`, with no supertype, since "Island" would be our guess; then the inn's `parent_location`, compared inside the write, only where it has none. The bar says "The inn is in The island now. The island is a Location."
- **Only an area on the map** writes nothing and is remembered for that area in this browser (`area:<zone id>` beside the strand's lines, so a re-key moves it). The bar's own acts are back.

**Where it stands**: the Pin lies inside the outline (`insideOutline`), whichever of the two was there first, and whether the Pin came from the bar or any other way that puts one Pin down (the toast gives way to the bar). While a row of Locations is laid out ("Put a Location here" stays armed, and there is one line at a time) only after the last one left, which ends the laying out (1.162.0). An area that was kept without a name (`isGivenZoneName`) is asked about as "What is this area?".
- Not for a line, an area with no name, one that is some Location's Zone, one the map hides, or one answered "Only an area". Closed without an answer, it may be asked again when something next comes into that area.
- Not for a Location that is proposed or hidden, lies in another one, bears the area's own name (then it is that Location, and "It is The inn" stands first), or may not be changed by this person. Never in the tour, the demo or a view-only world.
- In several areas, about the smallest. Several Locations in one area: about the strand's, else the one last touched.

**No twin, no ring** (`namesake`, `mayHold`): a Location of that name is taken only where exactly one has it, it has no Zone, it is neither proposed nor hidden (the Picture draws neither, so the area would stand there for nobody), this person may change it, whoever made it, and it does not lie in the inn at any step up. Else a new one is made. A way up that is a ring already ends, and takes nobody in.

**At the press** the same question is asked of the folder once more: where it no longer holds (the Pin was moved out, the area is gone or somebody's Zone by now), nothing is written and the bar goes. One write runs at a time for an area (`holdArea`), held outside the bar, which a press on the map takes away: until it is through and the list is read again, that area is not asked about.

**A long name** is cut to 32 letters in the question and the first answer, so that the question mark and "is in it" always stand; the title and a screen reader have it whole.

**A write that fails**: where the second write failed, the bar says "The island is a Location now. The inn is not in it yet." with the first answer alone, for the rest; it finds the Location made before and makes no other. **Known**: a reload between the two writes, or closing that bar, leaves the inn outside the island, and nothing asks again, since the area is a Location by then. The inn's page has the link.

The answer's last words never break before "it" (a no-break space, 1.161.0).

**Guards**: `tests/unit/area-question.test.ts`, `tests/unit/zone-draw-by-hand.test.ts`, `tests/e2e/where-is-it.spec.ts`.

### 3.11 A sea round the island (1.161.0)

**Why**: whoever draws an island sees a turquoise shape in a black box. Atlas can't know that it is an island: it may be a kingdom or a wood. So the sea comes by one press, never by itself.

**The press** (`turnGround`, `src/tabs/right/map-after-bar.ts`): **Sea round it** stands in the bar of §3.9 where its words end with an area, just kept or just made a Location, after the Location's acts, or after Draw more where there are none. Pressed, the same button says **No sea**; the bar, its words and the focus stay. No sea stands only in the bar whose press made the sea (`BarFacts.ground.made`). Later the way out is the Background colour on the Map's own page, where the water stands as any colour does.
- **Offered only** (`mayTakeSea`, `src/tabs/right/map-sea.ts`, pure) on a Map with no picture, no style and no colour of its own, whatever stands in the field; with no picture under it either (a laid-out Map's ground, §16); to whoever may change the Map; not in the demo, a view-only world or the tour.
- **Not for an area inside another one** of the Map (1.163.0, `liesInAnotherArea`, `src/tabs/right/zone-derived.ts`): a stranger who drew three woods inland was offered the sea three times. An island drawn second lies in none and still gets it. Drawn by hand, an area lies in a larger one when three quarters of its points do (`liesIn`); one the map hides counts too. Nor for an area whose name is a wood's: it is offered the green in the same spot (§3.12).
- **Written**: the Map's `background_color`, `#0c2531`, and nothing else; taken away, it is null. Both are compared inside the write: the sea goes only onto a Map that still has none of the three, and No sea takes only this water. One write runs at a time for a Map. What the button says is read from the Map at every change, so it is right after a slow write, a failing one, or somebody else's.

**The look**, wherever the colour of a Map with no picture is exactly this water (`wearsSea`: trimmed, in any case of letters), unless it is laid out over another Map's ground (§16), which is then what one sees on it:
- The water fills the pane, round the canvas too, and no frame parts the two (`applyFlat`).
- **A plain area is an island** (`isPlainArea`: a polygon with no colour of its own, none from a world style rule, and no water by its kind; no map style on the Map): sand with a shore, three lines round it 11, 21 and 34 px out (`ISLAND`, an `InkTreatment` with `island`). It is no map style: names stay chips where they stand, and a hovered or selected one glows as on any map. An area with a colour, and every line, is what it was. So is a **lake or a sea** (`isWaterArea`, the kind of §15 read from the subtype), with a colour or without: no sand, and no lines round it. No other kind changes anything here.
- **One water round all of them** (`ZoneOverlay.applySeaOrder`, `drawShores`): the bands lowest, by rank, the widest of every island first, so where two shores are close the lines run round both and no water lies on another's land; then the land with the lakes and seas in it, the larger first, so a wood or a lake on an island stays to be seen and pressed, and an islet on the lake; then the other colours and the lines in their plain order. A kingdom with a colour stays over the land whatever its size: under it, it would vanish beneath the sand. Off the sea, `applyPlainOrder` gives everybody the order of a plain load.
- **Not a band for each island**, as a style draws its shore (`underLayers`): six more paths for each made a zoom at 300 areas take 2.5 times as long. One path holds the outlines of the islands in sight and draws nothing itself; each band is a `<use>` of it with a stroke of its own. It is drawn again before the next frame when an island comes, goes, is hidden (its eye, the date, the layer) or changes its outline, in somebody's hand too.

**Not in it**: a sea on a Map with a picture; a coast that is a line; the drawn sea on a published page or in another tool, which show the colour where they paint one.

**Guards**: `tests/unit/map-sea.test.ts`, `tests/unit/zone-sea.test.ts`, `tests/unit/zone-draw-by-hand.test.ts`, `tests/e2e/sea-and-way-back.spec.ts`.

### 3.12 A wood (1.163.0)

**Why**: the same stranger looked for a green and found none. Atlas can't know what an area is, but its name often says it, so the bar of §3.9 offers one ground: the green where the name is a wood's, else the sea.

**The press** (`turnGround`, beside the sea's): **Make it green**, and pressed **No green**, on the sea's terms (the same button turns, it stands only in the bar whose press made it, one write at a time, compared inside the write).
- **Offered** where the area's name holds *wood, forest, grove, jungle, copse*, one or many, or *trees* as a word of its own, in any case (`namesWood`, `src/tabs/right/map-wood.ts`, pure), and its kind is no water; on a Map with no picture, its own or the ground it is laid out over, and no style. The Map may have a colour, the sea included. The area has none, neither its own nor its kind's; and this person may change the area, whosever the Map is.
- **Written**: the area's `atlas_color`, `#3b5740`, and nothing else; taken away, it is null. Later the area's own page gives it another colour, as it does any area (it takes one away only where the kind has a colour of its own to go back to). That it is a wood stands nowhere: the kind of §15 is the person's word, and no press guesses it.

**The look**, wherever a polygon's own colour is exactly this green and the Map has no picture under it and no style (`isWood`, `drawsWoods`): the ground with a few crowns (the pattern `crowns`) and a hem of small ones. On a picture, in a style, on a published page and in other tools it is a plain green area.
- **The hem** is the outline once more, a row of round dots (a dash of no length with round ends) 9 px apart, light ones and the ground's own on them, the ground over their inner halves. No point is worked out for it, and it has one size on the screen at every zoom.
- **One hem for all the woods of a step** (`ZoneOverlay.layWoods`, `strokesOf`): one path holds their outlines and draws nothing itself, with two `<use>`s of it, as the shores of §3.11. Each wood keeps its one path, which is what is pressed. Lit, it has a line of its own, since the hem is shared.
- **A wood in a wood is one step darker**, a third as the second. The step is worked out from the woods in sight (`weaveWoods`, `src/visualization/leaflet-2d/zone-woods.ts`, pure) and never stored, and worked out again before the next frame when one is moved, reshaped, hidden, coloured or gone.
- **What lies over what**: a wood hides what is under it, so whatever would vanish comes over it: a smaller area it meets (a lake, a glade), a larger one whose border runs through it, a river drawn as an area from side to side (`areasMeet`: a point of one in the other, or edges that cross), and every line. Under the woods all have the order they had, and an area that holds a wood is under it, so the wood is the one pressed. An island of the sea is over a wood only as a glade, under three quarters of its size: a wood drawn a little beyond its island is not hidden by the sand.
- **An opacity of the area's own** (`atlas_opacity`; not the map's default nor a kind's) fades the wood as one, hem and ground together, never under 0.15, as any area keeps its line. Such a wood has a hem of its own, and its path shows nothing and takes the presses.
- The name's chip has the hem's green for its hairline; the ground's own was not to be seen on it.

**Measured** with 300 areas of 24 points, 100 of them woods, against the same 300 plain, medians in Chromium at a desk: a zoom step 45 ms and 47 ms, a pan step 35 ms and 38 ms, on the sea 46 and 51, 33 and 34. The hem's dots cost the drawing threads more (a zoom step 35 ms of theirs against 9), beside the page's own thread. The order of 300 areas in each other, 100 points each, takes about 100 ms the first time (it was 1.6 s): the boxes first, then only the edges at a spot's own height, and what was found of two outlines is kept until one of them moves.

**Known**: Leaflet cuts an outline at the pane, so the crowns along a wood larger than the pane may settle a few px along its edge after a drag. **Not in it**: a colour picker in the bar, other grounds, a drawn wood on a published page.

**Guards**: `tests/unit/map-wood.test.ts`, `tests/unit/zone-woods.test.ts`, `tests/unit/zone-draw-by-hand.test.ts`, `tests/e2e/a-wood.spec.ts`.

### 3.13 The way to a Pin, and its round (1.163.0)

**Why**: a stranger pressed the Pin of their inn on its page and saw only brown. On a map with no picture nothing is round a Pin to know it by but the area it lies in.
- **The way** (`panMapTabTo(…, 'pin')`, `src/tabs/right/map-way-to-pin.ts`): a press that leads to a Pin, on an element's page, on the Pin's own, or in the element list, shows the whole smallest area in sight the Pin lies in, 28 px of air round it, never closer than zoom 1, where a Pin is shown anywhere. The bar, the chips, the date, the zooms and whatever else over the map takes a press count as taken (`roomBeside`: each costs the side that leaves the area largest). Where the map's own edge would hold the area under one of them, the view stands further off. In no area in sight, on a picture, or where the area does not fit even from as far off as the map goes (a Map of 12,000): the Pin in the middle at zoom 1, as before. A press that leads to a zone or a marker is what it was.
- **The round**: on a map with no picture a Pin's sign stands on a small dark round, its name's own ground (`src/visualization/leaflet-2d/pin-rounds.ts`, asked for by `syncPins`), to be told from sand, wood and water. Not under a style, which prints the signs in its ink, dark on paper; nor for the pin shape, which is filled already. All the rounds lie in a pane under all the signs, so none cuts a sign's map badge or darkens a neighbour, and each goes along with its Pin.

**Guards**: `tests/unit/map-way-to-pin.test.ts`, `tests/unit/pin-rounds.test.ts`, `tests/e2e/a-wood.spec.ts`.

### 3.14 A track and a road (1.165.0)

**Why**: a stranger drew a track through their wood, and it lay on it in the Zone's own cyan, the one thing on that map that still looked like a tool's mark. A track is a track by its name, and a line has no use for a question.

**Written** as the line is kept (`ownColour` in `zone-drawing.ts`, `keepShape`): the line's `atlas_color`, `#d8cda6`, in the write that makes it, where its name holds *track, path, way* or *road* as a word of its own, in any case (`namesTrack`, `src/tabs/right/map-track.ts`, pure); on a Map with no picture, its own or the ground it is laid out over, and no style; not in the demo, the tour or a view-only world. No press, and nothing says so. Where a world style rule gives that kind of line a colour, a width or a stroke, by its subtype or as a line, nothing is written (`isRuled`): what somebody chose for their lines wins whole. A line that is there already is never touched, neither on opening nor on renaming or moving. Its page gives it another colour, as any line's; it takes the colour away only where a rule colours the kind by then, to go back to.

**The look**, wherever a line's own colour is exactly this sand, its name holds one of the four words, no world style rule gives its kind a colour, a width or a stroke, and the Map has no picture under it and no style (`trackLook`): a track, a path and a way are dashed, 2.1 px wide; a road, and a name with both words, is whole and 3.2 px. Each lies on a dark bed, 4.6 and 6.4 px. All of it in screen pixels, the same at every zoom. With another name, under such a rule (by whose width and stroke it is drawn), on a picture, in a style, on a published page and in other tools it is a plain line of that colour.
- **One bed for all the lines of a look** (`ZoneOverlay.layWoods`, `strokesOf`), as the hem of §3.12: a path that holds them and draws nothing itself, with one `<use>` of it. Where a track is in sight, the beds lie over all the areas and under all the lines, so no bed darkens another line; and every line lies over the areas, as where there is a wood. The tracks and roads lie over the other lines, whichever was drawn first, as a ford or a plank goes over a brook; among themselves they keep the order they were drawn in.
- Lit, chosen or being shaped it changes as any line does (a pixel wider, the glow, the shaping's own dashes), and the unseen 20 px that a finger finds are the same. Its name keeps its chip, with the sand for its hairline.

**Measured** with 300 lines of 24 points, 100 of them tracks, against the same 300 plain, medians in Chromium at a desk: a zoom step 35 ms and 38 ms, a pan step 26 ms and 27 ms, so no slower. The dashes and the bed cost the drawing threads more (8 ms a step of theirs against 4), beside the page's own thread.

**Known**: Leaflet cuts a line at the pane, so the dashes of a track longer than the pane may settle a few px along it after a drag. Drawn uncut they would not, but then a track costs those threads its whole length at every zoom: with 100 of them, 60 ms a step at the nearest zooms instead of 2. An area some 6 px across that lies on an older line can't be pressed while a track is in sight, since the lines lie over the areas then, each with its 20 px for a finger; zooming in frees it. **Not in it**: a river's blue, a press in the bar.

**Guards**: `tests/unit/map-track.test.ts`, `tests/unit/zone-tracks.test.ts`, `tests/unit/zone-draw-by-hand.test.ts`, `tests/e2e/a-track.spec.ts`.

### 3.15 A wood needs no sign (1.171.0)

**Why**: a wood drawn with its trees had the same green castle on its middle as the villages. The sign only says that here is a Location, and a wood is the one thing on a map that needs none, since one sees the trees. On a paper map its name is written across it.

**Which Pins** (`pinsByName`, `src/core/pins-by-name.ts`, pure): one whose Location has a Zone of its own (`zoneOf`) that is drawn as an area on this very map, in sight (`ZoneOverlay.getArea`), with the Pin inside its outline, and only where the area says what it is (`saysWhatItIs`): its kind is forest, marsh, range, desert, lake or sea (`zoneKindOf`), or its own colour is the green of a wood (§3.12). A plain area, a territory and a landmass say how much belongs to a Location and not what stands there, so a city with plain land drawn round it keeps its sign. Not where several Locations have the one Zone, which is then no one's own; not for a line; not for an area hidden by its switch, its eye or its date; not where the Pin lies outside. Those keep the sign. It is worked out at every sync of the Pins and whenever an area comes, goes, is hidden or shown (`refreshPinsByName`, `src/tabs/right/map-pins-by-name.ts`); nothing is written. The teardrop and a map style keep their own look for Pins.

**The name is the Pin** (`NamePin`, `src/visualization/leaflet-2d/name-pin.ts`): the Pin's marker shows the name in the place of the sign, so a press, a right-click, a hold, a drag, the keyboard, the trash and whoever stands there (§3.8a) find it as they find a sign. Under a finger it is 44 px high whatever its letters are, and it lies under every sign, so a neighbour's sign keeps its own press. In that air another name's letters, or its dot, come first (`pressIsHis`): a press on them opens what they name, and a hold or a drag there is the map's. The ring of a hold goes round the name. While an area is being shaped the name is only lettering and takes no press.

**Where** (`nameInAreaPlaces`): its middle on the Pin's spot. Where the area is narrower or lower on the screen than the name just now, right under the area, as a Zone's own name hangs; there too where the middle has no room. No other place. It takes part in the density pass as any Pin's name does, but doesn't step aside for another (`stays`), and the area's own name, where it is the same, is not written beside it. Carried, the Pin is put down where it is seen, as one with a sign is (§3.16); where the name stands apart from its spot, the dot shows on the spot meanwhile, so that one sees where the Pin will stand. Outside its area the dashed line of a carry goes to the area's nearest edge, which says whose name it is. While a Pin is held or carried no pass moves its name. The trash goes by where the hand is, for a name as for a sign, and by nothing that is drawn. A carry that is cut short (the Pin is hidden or drawn anew, a second finger comes, the system takes the touch) leaves nothing to see: the Pin is where it was, and nothing is written (`cutShort`).

**The dot**: where the Pins' names are off (never, on hover, over the count), or the name has found no room, a round dot, 10 px across with a light edge, in the colour a Location's sign has on this map, stands on the spot and is held and pressed the same. No other name lies over it.

**Known**: a Location with a Map of its own loses the small map badge with its sign; the hover text still says it. **Not in it**: a sign for each kind, since Atlas doesn't guess from a name what something is; the published page and the page viewer, which draw maps by their own code.

**Guards**: `tests/unit/map-pins-by-name.test.ts`, `tests/unit/map-label-density.test.ts`, `tests/e2e/a-wood-needs-no-sign.spec.ts`.

### 3.16 Somebody beside a house, and a Pin in the hand (1.173.0)

**Why**: with the whole map on a phone "right beside the harbour" comes to under 10 px, and a sign is wider than that: whoever stands there lay under the castle. Where somebody stands is the one thing the person said themselves, so the Pin doesn't move.

**A step aside** (`stepsAside`, `src/tabs/right/pin-steps.ts`, pure): the sign of a Character or a Creature that covers more than a quarter of another Pin's sign, or is covered by it so, is drawn a step away: along the line from that spot to their own, until 2 px lie between the two, and never further than a sign is wide; from the very same spot down and to the right. Where it would lie on a third, the nearest of the eight directions that is free; with none free it stays. Nobody steps onto the spot of one who comes later. The other Pin stays; of two people the one with the later id steps, so one view is always drawn the same. A name that stands for its Pin (§3.15) counts with its box. It is reckoned from the Pins' own coordinates at this zoom, not from rounded places on the screen, which would turn it as the map is dragged.

**On the screen alone** (`placeSigns`, at the head of the density pass): the sign, its name and its round are drawn off the spot by the style sheet's `translate`, since Leaflet owns `transform`; whoever stands at a Pin (§3.8a) finds room round where the signs are drawn. Nothing is written, a zoom saves nothing, and zoomed in there is no step. People's signs lie over the others', by less than what is laid over all signs: an area's handles and the door to a submap. The teardrop's tip is on its spot and stays there; only the order holds for it.

**In the hand, one rule** (`Carry`, `src/visualization/leaflet-2d/carry.ts`): **a Pin is put down where it is seen.** A fingertip covers what it holds, so a Pin a finger has lifted rises until its foot is 24 px above the finger's middle, a sign and a name alike; with a mouse it stays under the pointer. As it sets out, whatever it is drawn off its spot, step and rise, becomes its way, so nothing leaps and it lands where it showed itself; then it is asked anew whether it has to step aside there. Near the map's foot, where a finger has no room under it, it rises less, down to nothing, so the last of the map is reached. Held and let go, or cut short, writes nothing and it is back where it was drawn; so does a hand that went no further than 10 px while the Pin was drawn off its spot, since that is a finger that trembled or a click that slipped, and the press that follows is a press. In the hand every Pin is over everything. Its name goes along, over the sign where a finger would cover it, and shows though there was no room for it at rest. A dashed line goes from the Pin back to where it came from, for a name alone to its area (`Carry.reach`), in a pane of its own under every sign and name.

**Not in it**: a line from the sign to its true spot; a step for Objects and Events; the published page and the page viewer.

**Guards**: `tests/unit/pin-steps.test.ts` (a hundred maps by seed), `tests/e2e/beside-a-house.spec.ts`, `tests/e2e/map-finger.spec.ts`.

---

## 4. Image source rules

**Two slots per map**: `image_url` (string, schema field, canonical, syncs to API) and `image_media_id` (atlas-extension, references a local file in `media/`, never syncs).

**Display precedence** (same in local-only AND api-linked worlds):
1. If `image_url` is an address → load and display it. A path of the world's folder (`media/…`, conv. 212) is none: the Map goes on to 2. If it does not load (offline, a dead address) and there is an `image_media_id`, the local file is shown at the stored size, and a chip says so.
2. Else if `image_media_id` is set → load the local blob and display it.
3. Else → the sized FLAT CANVAS (§4.2) — imageless maps are first-class (the old grid fallback + view/placement refusals are retired).

**Edge-color extraction** runs on whichever image actually rendered. Cached per URL (avoid network re-fetch on every mount).

**UI badges**:
- Map index row with image badge → tooltip "image: URL" or "image: local file" depending on which is rendering.
- Map create modal — see §3.2 hint dynamics.
- Map detail — when both are set, show a small indicator near the image_url field: *"local image stored as fallback (not shown while URL is set)."*

**A picture no longer used** (1.174.0): swapping or clearing a local picture, or deleting its Map, leaves the file in `media/`, and somebody who swapped it for what it showed would still hand it on with the folder. So it is named, never deleted unasked: under the Local image row ("harbour.png is no longer used, but it is still kept with this world. Delete it"), and for the whole world in Settings, This world, where the pictures of deleted Maps are found too (`src/middle/unused-pictures.ts`). Which files count is the store's (`listUnusedMedia`, `src/store/unused-media.ts`): a file with its own note, in the folder of the element the note names, that no element names in `image_media_id`. Left out: a file two notes name, every file beside a note that can't be read, a loose file, and a picture put there in this session that its Map has not named yet. The list is drawn from what Atlas has read. **The press asks the disk** (`keptBy`): it reads the text of every element's file, and where one holds the picture's id, or can't be read whole just now (held, empty, cut short, in another encoding), nothing is deleted and the file is named. The Maps are read last. So no file Atlas doesn't serve has to be thought of: a second copy, a `.JSON`, conflict markers, a Map another program wrote a moment ago. A copy in `.atlas/quarantine/` does not count: nothing shows it, and the person has said yes to this very file. All of it in the element's own write chain; the picture goes first and its note after it. `addMedia` takes no name a note still holds, and a New map form that is tried again puts its picture there anew if it was deleted meanwhile. In a folder another program keeps in step, a picture can come before the Map that names it, and is listed until that one is there.

**Local image on EXISTING maps**: the element editor shows a maps-only "Local image" row directly under Image URL (`src/middle/element-detail-map-image.ts`): choose/replace/clear a folder-stored file (addMedia 'base-image' → `image_media_id`). Same primitives as the create flow. Note: the create modal's configure-existing mode has zero callers (dead path — do not wire without exercising it first).

**Push behavior on api-linked worlds** (already correct in atlas-extension layer): `image_url` syncs. `image_media_id` and the actual media blob stay local. Other machines accessing the same api-linked world only see whatever `image_url` provides.

**Implication**: a user with only `image_media_id` (no URL) on an api-linked world has a map that displays locally but shows as image-less on other machines. So Make online asks whether those pictures go up too (`src/sync/map-pictures.ts`; never ticked beforehand, since an uploaded picture is open to anyone with its link), and on an online world the Local image row has "Put it online". Each picture becomes the map's `image_url`; the local file stays.

### 4.1 Pin coordinates anchor to the stored canvas dims (reshaped)

**Origin (atlas 1.8)**: `x`/`y` run from the map's BOTTOM-left, the schema's origin, and ARE Leaflet CRS.Simple `lng`/`lat` (`CoordinateUtils.ts`, no height in the conversion). Before 1.8 atlas stored y top-down; the map gear popover's "Flip pins and zones" mirrors one map once. DESIGN_LAWS convention 97.

Pins anchor to the map's coordinate system, whose size is the stored `width`/`height`. The old image gate ("pin placement refused without an image") existed to prevent the "pins-placed-on-default-2000-grid-then-canvas-shrinks-to-image" bug; now that protection comes from **durable stored dims** instead of a refusal — every map carries `width`/`height` (decoded from its image, or the §4.2 imageless default), so the coordinate space never silently changes shape under the pins. The gate and its toasts are removed from all four sites (placement click, contextual right-click, sidebar drag-drop, zone drawing).

**Implication when changing an image**: pins keep their stored coordinates (measured from the bottom edge since 1.8). If the new image has different dimensions, pin display positions may look "off" relative to image content — but the pins didn't move; the world under them did. Atlas does not auto-rescale pin coords on image change, by design. Users can manually adjust or accept the new positions.

**Adding an image to a blank canvas (the ONE exception to coords-kept)**: the blank square was never geography, so the sketch's RELATIVE layout is its meaning. Pins AND zone markers scale proportionally (`core/map-spatial-scale.ts` kernel, applied via `middle/map-attach-scale.ts` through the per-id chains) from the old canvas into the decoded image dims — no options fork (border-clamp piles pins on edges, keep-outside strands them invisibly, remove is what delete is for; Titus's call 2026-07-20). The local-image row (which can veto pre-write) confirms first ("N pins and M zone points will scale with the canvas onto the image"); the `image_url` field edit (already committed at hook time) scales after decode and toasts. Both paths re-persist `width`/`height` from the decoded image (the local-attach path previously skipped this when dims were already stored — the stretch trap, now closed). Image→image swaps still never scale.

**Small images (a tester's find)**: when an attached image's shorter side is under `SMALL_MAP_IMAGE_MIN_SIDE` (600px), attach paths show a soft "pin placement will be coarse" hint. Never a block.

### 4.2 Imageless maps — the flat canvas

An imageless map is a first-class working surface, not a config-pending state:

- **Stored size**: maps created without an image are stamped `width = height = IMAGELESS_MAP_SIZE` (2000, square — Titus's call 2026-07-20); one made by Home's "Draw its map" takes the proportions of the pane it opens in, 2000 on the shorter side and at most 4000 on the longer (`mapSizeFor`, `src/core/map-question.ts`), so a phone's whole screen is map. Legacy imageless maps get the same dims persisted once on first tab open (mirrors the URL-decode persist). Stored dims make the space identical on every device; the constant can change without moving anyone's pins.
- **Backdrop**: one flat rectangle spanning the canvas — `background_color` when set, a quiet translucent panel tone otherwise, hairline cyan edge marking the bounds; with the sea's water as its colour, no edge and water all round (§3.11). No default grid (flat, Titus's call); the ⚙ "Show grid" pref composes a grid overlay on top for users who want scaffolding. `sourceKey` includes `background_color` so edits re-apply live.
- **Full capability**: the tab opens normally (openMapTab refusal + element-detail divert removed; the old `ensureMapTabOpen` recursion guard is gone with it), pins place, zones draw, drag-drop works. The map-index row's muted-imageless treatment is retired.
- **Create flow**: the create modal auto-opens the tab with or without an image ("place pins now, add art later" — and when the art arrives, the sketch scales onto it, §4.1).
- **Broken image URLs** (S300b): when the browser can't load a map's `image_url` (404, CORS, dead host), the tab falls back to the flat canvas + an honest chip instead of Leaflet's white void (`setBackgroundImage`'s `onError`). Stored dims keep the coordinate space; nothing moves.
- **A written size is kept as written** (1.124.10, the map-space reading's "as written, 0 included"): only a missing `width` or `height` (absent or null) is persisted at first open. A size of 0 or below stays in the file; the tab draws in `drawnFrame` (`src/tabs/right/map-frame.ts`): the written size when both are above 0, else the picture's measured size (kept in this browser per map and picture since 1.124.14, `atlas_map_picture_measures`, at most 300 maps), else per axis the written size above 0 or the square. A measure that changes the frame remounts the tab through the dims-flip below (`frameMeasured`), and a cached tab whose canvas differs from the frame when it is shown again mounts fresh (`mountMapTab`), since pin placement, dragging and zone drawing clamp to the canvas. So a map drawn in a measure (a size of 0 or below, a view-only map with none, a local picture with none) opens in the measured frame at once and keeps its saved camera; until 1.124.14 every load drew the fallback first, then flipped and cleared the camera. A picture changed at the same address is measured again and flips as before.
- **Dims-flip remount** (right-pane `lastActiveMapDimsKey`, keyed on `drawnFrame`): when the active map's frame changes, the tab disposes + remounts so the manager/interactions/zone overlay convert in the new space; the saved camera is CLEARED first (it targeted the old space). Background tabs get cache-evicted by `refreshCachedBackgrounds` instead; do not add a second active-tab remount path (it races this one into an empty pane).
- **Sharing**: unchanged — `freezeMapBlock` ships only maps with a public `https` image_url (D3), so imageless maps don't publish as map blocks; local-media maps were already in that boat. Revisit if a "flat canvas on the published page" ask ever sharpens.

**Placement-mode feedback**: arming placement (the +pin button, or the tour) now gives real feedback — the +pin icon lights cyan (`[data-action="pin-element"].active`), a "Click the map to place <name>" banner ("Tap where <name> is" where a finger pressed last) floats over the active map (`src/tabs/right/map-placement-hint.ts`, a boot-installed state watcher), the map cursor becomes a crosshair (`body.atlas-placing` — the class was defined long before but never applied until now), and **Esc cancels** (owned via a skip in the deselect-to-home hotkey guard). Before this, clicking +pin gave no visible state at all.

**Pin labels default**: `FACTORY_DEFAULTS.pin_labels` is now `'always'` (was `'hover'`), matching `zone_labels` — pins are discoverable at a glance out of the box. Per-map ⚙ / the settings Maps-defaults editor can dial back to `'hover'`/`'threshold'`/`'never'`; existing saved user defaults are untouched.

---

## 5. Tab state across world switches (revised)

**Decision**: `ui.rightTabs` is GLOBAL across world switches. Tabs persist when changing worlds; tabs whose `mapId` isn't in the current world's `data.elements` render as stale (darkened, italic, cloud_off icon, click anywhere on the tab to close). User decides when to close cross-world tabs. Since 1.177.0 such a tab is never the one in front, and it stands behind this world's own.

**Why this model**: per-world tab persistence (the original M2 attempt) auto-replaced tabs on world switch, which felt like "tabs closing" to the user even though they were technically being snapshotted. The global model with stale-rendering matches the user's mental model: "my open tabs stay where I put them; ones from other worlds are dimmed but recoverable."

**Implementation** (current):
- `right-pane.ts` checks each tab's mapId against `data.elements` on every render. Missing → `atlas-tab-stale` class + click handler that closes (vs activates).
- **In front** (1.177.0, `src/tabs/right/front-tab.ts`): a chosen tab whose map belongs to another world gives its place to the map list, asked at the drawing and never written, so it is in front again in its own world unless another tab was chosen meanwhile (all worlds share one chosen tab). While a world is still read its own map's tab says nothing of a missing map. A new world met "Map from another world" over a third of the screen, and on a phone such tabs pushed its own map's out of sight, so the bar draws this world's tabs first. What does something with the map on screen without looking it up among the elements asks `frontTab`, never `rightActiveIndex` alone. Guard: `tests/unit/front-tab.test.ts`.
- The pane of a map gone from this very world (`map-tab-stale.ts`, deleted in another window) says so, with an explicit Close button.
- `activateWorld` does NOT touch `ui.rightTabs` on world switch. Tabs persist.
- Per-world snapshot helpers (`setWorldRightTabs` / `getWorldRightTabs`) were removed in the 2026-07-10 dead-export cleanup (dead-by-design since tabs went global); `right_tabs` stays on `WorldRegistryEntry` as a documented-but-unused field if per-world persistence is ever revived.

**A single Map first** (1.172.0, `src/tabs/right/only-map-first.ts`): as a world's elements are first read in this browser, and it has exactly one Map, that Map opens in place of the map list or of a stale tab. Asked once for each world (`atlas_only_map_shown_v1`), never over the Web, the family tree or a live map, never in the tour, nor in a world begun empty here. What is chosen afterwards stays. Guard: `tests/unit/only-map-first.test.ts`.

---

## 6. Test world fixtures

Three OW worlds. They are created via API after this doc lands. Each is a self-contained test case for the tree-builder.

### World A — Pure parent_map nesting (sci-fi multiverse)

No Location elements. Pure parent_map chain.

```
Maps:
  Multiverse                          hierarchy=0
  Universe Alpha    parent=Multiverse hierarchy=0
  Universe Beta     parent=Multiverse hierarchy=1
  Continent Aurora  parent=Alpha      hierarchy=0
  Continent Borealis parent=Alpha     hierarchy=1
  Continent Caelum  parent=Beta       hierarchy=0
  Eldoria City      parent=Aurora     hierarchy=0
  Twin City         parent=Aurora     hierarchy=1
  Castle Interior   parent=Eldoria    hierarchy=0
```

Tree-build expected output: 1 root (Multiverse), full 4-deep tree.

### World B — Pure location-based (TTRPG city)

Maps anchor to Locations only; no explicit parent_map.

```
Locations (with parent_location):
  Region        parent=null
  City          parent=Region
  District N    parent=City
  District S    parent=City
  Block A       parent=District N
  Tavern        parent=Block A
  Castle        parent=City

Maps:
  Region Overview    location=Region
  City Map           location=City
  Tavern Interior    location=Tavern
  Castle Map         location=Castle
```

Tree-build expected output: 1 root (Region Overview). City Map under it (chain City→Region). Tavern Interior under City Map (chain Tavern→Block A→District N→City). Castle Map under City Map (chain Castle→City). Districts and Block A have no map; the algorithm hops past them.

### World C — Messy mix

Combines explicit overrides, orphans, multi-map locations, dangling references.

```
Locations:
  Aurora       parent=null
  Eldoria      parent=Aurora
  Castle       parent=Eldoria
  Tavern Loc   parent=null (orphan branch)

Maps:
  World Overview                                                     (general, no location)
  Eldoria City        location=Eldoria                                (loc-bound, Aurora has no map → surfaces at root with chip)
  Castle Floor 1      location=Castle                                 (inferred under Eldoria City)
  Castle Floor 2      location=Castle  hierarchy=1
  Throne Room         location=Castle  hierarchy=2
  Free-floating Tavern  parent=Eldoria City                            (explicit override; no location field)
  Orphan Map          location=Tavern Loc                              (orphan branch, surfaces at root with chip)
  Broken Child        parent=<nonexistent uuid>                        (dangling parent_map → root + warning)
```

Tree-build expected output:
- 4 roots in the standard's groups: `World Overview` (the world's own), `Eldoria City`, `Orphan Map` (located roots, one set per location), `Broken Child` (a broken parent, last).
- Under Eldoria City: Free-floating Tavern (its `parent_map` child) first, then the Castle set inferred by location: Castle Floor 1 (h=0), Castle Floor 2 (h=1), Throne Room (h=2).
- See `tests/unit/map-tree.test.ts` for the formal expectation (a snapshot string).

Edge cases this exercises: location-inferred placement, hierarchy sort, explicit override coexisting with inferred siblings, orphan loc-bound, dangling parent_map.

**Sibling ordering reminder**: since 1.124.1 a node's `parent_map` children come before the maps inferred under it, and each location's inferred maps form a set of their own (§1 "hierarchy"); the number orders only inside a set. The tests are the contract (`tests/unit/map-tree.test.ts`, `tests/unit/map-tree-groups.test.ts`).

### Fixture format

Each world's fixture lives at `tests/fixtures/map-worlds/world-{a,b,c}.ts` — pure data, importable into both unit tests and an API-population script.

---

## 7. Schema-updates pile

To submit after maps work stabilizes. Likely a single council motion bundling the description updates.

| Field | Current description (assumed) | Proposed description |
|---|---|---|
| `Map.hierarchy` | (scale magnitude / mixed) | "Sibling ordering within a parent_map group or among maps sharing the same location. Lower comes first." |
| `Map.parent_map` | (zoom / unclear) | "Reference to a map that geographically contains this one. Used for explicit map nesting." |
| `Map.location` | (vague) | "Reference to the Location this map represents. Atlas infers placement in the map tree from this when parent_map is absent." |
| `Pin.element_type` | (technical) | possibly note that atlas-style UIs may restrict to non-spatial targets |

Pure documentation pass — no field changes, no schema breakage. Council briefing draft to come after the bouts land.

---

## 8. Open extensions

These are explicitly OUT of v1 scope but parked for later consideration. Not foundation work.

- ~~**Drag-to-reorder hierarchy**~~ — **Shipped** as Bout DR. Same-sibling-group only; drop above/below computed from cursor-Y vs row midpoint.
- ~~**Pin styling pass for map-having elements**~~ — **Shipped**: map glyph on pins whose linked element has a sub-map. A later fix narrowed an over-eager match (was firing on all pinned elements; now correctly Locations-with-submap only).

The following were considered and explicitly dropped by Titus — kept here for historical context, do NOT re-add to the backlog without a fresh design conversation:

- ~~**Zone-targets-map**~~ — dropped. Titus: bring up again if the use case ever sharpens.
- ~~**Map subtype as visual filter**~~ — dropped.
- ~~**Cross-element rendering on maps**~~ — dropped (ambient/ephemeral pins of "all Characters at this location"; out of scope for v1).
- ~~**Map locking via URL / shareable**~~ — dropped. Map state stays local UX pref.
- ~~**"Maps within" inverse search performance**~~ — dropped. Profile first if a real perf problem ever surfaces.
- ~~**Picker keyboard shortcut**~~ — dropped.
- ~~**Pin coord council motion**~~ — dropped (origin convention is already documented in the OW Pin schema field descriptions).

---

## 9. Out of scope

For total clarity, the following are NOT covered by this design and have separate ownership:

- Pin creation UX (already shipped — right-click + placement banner).
- Pin styling (its own future pass).
- Marker rendering and editing (separate spatial element class, not in this doc).
- Zone drawing and editing (separate, see §8 for zone-vs-map future thoughts).
- Pin coordinate rounding (`Math.round` to satisfy SDK integer requirement — minor fix, ships with Bout 2 quietly).
- Sync behavior of map fields (handled by the generic sync engine — no map-specific sync logic needed).
- Background-image upload to third-party hosting (out of scope; user pastes URL).
- Multi-floor 3D maps (`depth` field stays unused for now).

---

## 11. Map visual settings (per-map prefs popover)

Replaces the "no per-map controls" state that has stood since map work started. Per-map preferences for pin and zone rendering, accessible from a settings cog on the canvas toolbar (§12). Each map can override atlas-global defaults; defaults can be promoted from any map's current state.

### 11.1 Storage shape

Two localStorage keys:

```
atlas_map_view_defaults: MapViewPrefs     ← atlas-global defaults (single object)
atlas_map_view_prefs:    Record<mapId, Partial<MapViewPrefs>>  ← per-map overrides
```

Schema:

```ts
interface MapViewPrefs {
  pin_style:         'icon' | 'round-icon' | 'pin-shape';   // default: 'icon'
  pin_labels:        'auto' | 'always' | 'hover' | 'threshold' | 'never';  // default: 'auto' (was 'always')
  pin_label_threshold: number;                              // default: 6 (used iff pin_labels === 'threshold')
  pin_tint:          'type-color' | 'accent' | 'muted';     // default: 'type-color'
  show_grid:         boolean;                               // default: false
  grid_spacing:      50 | 100 | 200;                        // default: 100
  lock_pin_drag:     boolean;                               // default: false
  zone_fill_opacity: number;                                // default: 0.4
  zone_labels:       'auto' | 'always' | 'hover' | 'never'; // default: 'auto'
}
```

**`'auto'` = the density layer (`tabs/right/map-label-density.ts`).** Born on Sikelia (196 pins, 319 zones, one canvas): every label that has room is shown, and a label that would overprint a higher-ranked one drops. Rank: the selected element, then pins by world degree (incoming links + log of description length, the charts room's weight), then polygon zones, then line zones, bigger screen extent first. A pin label tries below, right, left, above its icon before dropping, and never covers another pin's icon or crosses the map's edge; a dropped pin label comes back as the hover tooltip. **A zone's name looks further only when all others stand** (1.162.0, `further` in `chooseVisibleLabels`): a second round over whoever was left out or has its own place off the screen, in the same order, so no name that shows without it goes or moves. A line tries its own place moved in from the map's side, over the line, then under and over it along its length (`ALONG_SHARES`), last over a Pin that stands on it; an area its own place moved in, inside at its pole where the whole name fits and no smaller area lies, then over it. By at most half its width, so what it names stands beneath it; never for a name more than twice as long as its zone is on screen, nor for lettering on a styled map. **Last, a name leaves a line that is not its own** (1.168.0, `moveOffLines`): once every name has its place, one of a line or an area that another line in sight runs through goes to the nearest of those further places that no such line crosses and no other name or Pin takes (the Pins' names too where they are always shown), lines before areas; how far is measured from its own place for a line and from the outline for an area, and two within a pixel of equally far go by the list, or a name would change sides as the map is dragged; an area also tries to one side under and over it and beside it (`areaNameAside`), and never lies on a smaller area, nor in a larger one it is not in, whose name it would seem. With no such place it stays, so no name is lost by it. Lettering on a styled map stays where its style puts it. A map prints a name once: a zone and the pin of the same name share one label, the pin's if it has room, else the zone's. (show's rule from a327199: an earlier version let the top tenth of pins by weight cover a lighter icon as a last resort, which at fit zoom on Moppetopia put Feltropolis and USS Fuzzball over their neighbours; the published page and the share preview follow the same rule in `share-page-render.ts` `declutterMapLabels`.) Re-run on every settled pan/zoom and after every pin/zone sync; boxes are computed from projected anchors + canvas-measured text (one calibration rect read per pass, zero forced layouts after), so a pass costs single-digit ms. **It reads nothing on its way** (1.162.0): Leaflet counts a zoom as over by a clock while its markers may still glide, so the pass first ends the glide (`endGlide`), for the names and for who stands at the Pins after them; the one label it measures is read against its own element, a Zone's without the margins the last pass moved it by (1.168.0: with them, every name was taken to stand that far off). Culling is a class (`atlas-label-culled`), never `display`, so it cannot fight the mode toggle or the hover fade. On a sparse map `'auto'` renders exactly as `'always'`.

**Label priority from world styles (DESIGN_ZONES §5b)**: a zone kind whose rule sets `label_priority` competes in the pin tier (priority 1) instead of after every pin, so the big rivers keep their names at fit.

**The icon-scale rule (same module, unconditional):** a pin icon is never wider than ~70% of the median gap between this map's pins at the current zoom (`pinScaleForSpacing`, floor 0.4). Sparse maps measure a gap wider than the icon and keep scale 1, so nothing existing changed; Sikelia's pins are 17px at fit and 32px one zoom in. Re-scaling patches the rendered `<img>` in place (no `setIcon`, which would replace 196 elements a zoom).

`getEffectiveMapPrefs(mapId)` merges atlas-global defaults with the per-map partial override. UI reads only the effective object.

### 11.2 Popover surface

Click the ⚙ settings cog on the canvas toolbar → left-anchored floating panel (~320px wide, full canvas height, dark glass aesthetic matching atlas conventions). Map remains visible to its right — the user sees changes apply live.

Layout:

```
┌─ Map visual settings ────────────────────────┐
│                                              │
│  Pin style                                   │
│  ( ) icon  ( ) round + icon  ( ) pin shape   │
│                                              │
│  Pin labels                                  │
│  (•) fit  ( ) always  ( ) hover  ( ) ≤ [6] visible  ( ) never │
│                                              │
│  Pin tint                                    │
│  (•) type color  ( ) accent  ( ) muted       │
│                                              │
│  ☐ Show grid                                 │
│     Spacing: ( ) 50  (•) 100  ( ) 200 px     │
│                                              │
│  ☐ Lock pin dragging                         │
│                                              │
│  ── Zones ──                                 │
│                                              │
│  Zone fill opacity   ━━━●━━━━━━━━━━  40%     │
│                                              │
│  Zone labels                                 │
│  (•) fit  ( ) always  ( ) hover  ( ) never   │
│                                              │
├──────────────────────────────────────────────┤
│  [ Save current as default for new maps ]    │
│  [ Reset to defaults ]                       │
└──────────────────────────────────────────────┘
```

Toggle interactions apply live — every change patches state and triggers re-render. `Reset to defaults` clears the per-map override (effective prefs become atlas-global defaults). `Save current as default for new maps` copies effective prefs into atlas-global defaults.

Close: click ⚙ again, click outside the popover, or hit Escape.

### 11.3 Pin rendering response

Pin visuals layer must re-render when `pin_style`, `pin_tint`, `pin_labels`, or `pin_label_threshold` change. The `pin-visuals.ts` cache key already includes badge state (Bout PB); extend it with style + tint composition. Labels render via Leaflet's tooltip/divIcon depending on `pin_labels` mode.

### 11.4 Grid rendering

When `show_grid === true`, render a `L.GridLayer` (or a custom canvas overlay) at the configured spacing. Subtle stroke (`rgba(255,255,255,0.08)`), 1px. Visually behind the image background where present.

### 11.5 Pin drag lock

When `lock_pin_drag === true`, the pin marker creation in `map-tab-pin-drag.ts` skips wiring drag events (or the drag handler short-circuits). User can still click pins, just can't move them. Useful for "published" maps where positions should be stable.

### 11.6 Zone opacity + labels

`zone_fill_opacity` applies as default to every zone on this map. Individual zones can override via the `atlas_opacity` extension field (DESIGN_ZONES.md §5). Zone labels (rendered above the centroid as a divIcon) follow `zone_labels` mode; individual zones with `atlas_label_visible === true` may force visibility.

---

## 12. Canvas toolbar (always visible above the leaflet canvas)

> **Order as shipped (Titus):** left set = settings | show zones · show pins | draw polygon · draw line (looking before making, dividers kept); right set = zones fold-out (the zone panel, DESIGN_ZONES §4.5) · fit-to-image (a view-state control, so it lives right) · open-map-element.


A thin row (~36px tall) docked at the top of each map tab's body, above the leaflet container. Map index tab (the pinned first tab) does NOT get a toolbar.

```
┌─ map tab body ─────────────────────────────────────────────────┐
│ [⚙] | [⬡ polygon] [╱ line] | [👁 zones] [👁 pins] | [⤢ fit]     │ ← toolbar (~36px)
├────────────────────────────────────────────────────────────────┤
│                                                                │
│                                                                │
│                   leaflet canvas                               │
│                                                                │
└────────────────────────────────────────────────────────────────┘
```

### 12.1 Buttons

| Button | Tooltip | Behavior |
|---|---|---|
| ⚙ | "Map visual settings" | Toggles the §11 popover |
| ⬡ | "Draw polygon" | Enters drawing mode (DESIGN_ZONES.md §2), or turns the shape in hand to an area. Lit while an area is drawn. Always enabled — the no-image gate was **removed** (zones draw on imageless maps; stored dims replace the refusal, see §4.2) (corrected 2026-07-22). |
| ╱ | "Draw line" | Same, for line mode. |
| add_location | "Put a Location here" | Arms the map (`src/tabs/right/map-put-location.ts`, `ui.pinPlacement` with no element): each press on it asks which Location stands there, by a search of those not on this map yet (`standsOn`: by a Pin, or as a Location whose own area is drawn here, 1.187.0); Enter takes the one of that whole name, or makes the one typed when no name in the world holds it; New Location makes it in any case. Where exactly one of those is left (1.160.0, `oneToPut` in `src/tabs/right/map-left-to-put.ts`), the line over the map names it, "Tap where The Drowned Bell stands", and a press puts it there unasked, which ends the laying out (1.162.0; after the time of a double press, whose second would else open the area); Another one, beside Done, brings the question back until the map is armed anew. The line follows the world while the map waits, and the press asks the same function again. Armed until Done, Escape, the button again, another tab or world. With a drawn shape not kept yet, its name is asked first. Never on a view-only world or in the tour. A sign alone where the switches leave no room for words. On a phone (560px and below) it has the second row of the toolbar with Fit and the map's own page beside it, from the start: whatever eye or count comes into the first row, the map holds still (1.162.0, measured from 320 to 540). | **Beside the map** (`src/tabs/right/map-edge.ts`, 1.135.0): a placing press, a right-click or a drop more than a hundredth of the side beyond the frame puts nothing down. While a placement waits, its line says `The map ends here.`, with a press that raises `height` or `width` (by a quarter, or as far as the press) on a map with no picture that this person may change; to the left and below nothing grows, since storage counts from the bottom left (conv. 97). Dragging a pin past the edge still stops at it.
| 👁 zones | "Hide zones" / "Show zones" | An eye with its word, only once the map holds a zone (in a pane under 400 px the word gives way to a small sign). Not kept. While hidden, a line on the map says so and brings them back. |
| 👁 pins | "Hide pins" / "Show pins" | The same for pins. A pin just placed or located brings hidden pins back. |
| ⤢ | "Fit to image" | Camera animates to fit the map's image bounds. |

Dividers between conceptual groups (settings | drawing | visibility | camera).

### 12.2 Drawing-mode toolbar state

While a shape is drawn, its button is lit. Pressing either turns the shape in hand and never drops it (DESIGN_ZONES.md §2.1); the strip's Cancel and Escape end the drawing.

### 12.3 DOM placement and flex layout

Toolbar mounts in `mountMapTab` inside `.atlas-tab-body`. The body becomes a vertical flex: toolbar (flex: 0 0 auto), leaflet container (flex: 1 1 0, min-height: 0). Disposal in `disposeMapTab`. Toolbar element gets `data-map-tab-toolbar` for test selectors.

---

## 13. Zone chip strip → toolbar dropdown (revised, ZC9)

**Original v1 design**: a bottom-of-canvas chip strip mirroring the pin chip strip pattern.

**Shipped instead**: a right-anchored dropdown on the canvas toolbar (see DESIGN_ZONES.md §4.5 for full rendering details). Trade-off: better canvas real estate, slight loss in at-a-glance scanning. Titus confirmed this direction; the strip is gone.

Mount: the toolbar button `zonesDropdownBtn` lives in `map-tab-toolbar.ts` (anchored right via a flex spacer). The dropdown panel is the same DOM element that was the chip strip (`entry.zoneStrip` in cache) — re-purposed via CSS class `.atlas-zones-dropdown-panel`. Hidden until the button toggles `.is-open`.

The §13.1-13.3 detail below is the original spec. Keep for archaeology; the as-shipped behavior is in DESIGN_ZONES.md §4.5.

---

### Original v1 spec (archaeology — not as-shipped)

Mirrors the existing pin chip strip pattern. Mounts at the bottom of each map tab's body, BELOW the leaflet canvas. Only renders when `listZonesOnMap(activeMapId, markers, zones).length > 0`.

### 13.1 Chip shape

```
┌─────────────────────────┐
│ ⬡ • Forest         × │
└─────────────────────────┘
```

- Shape glyph (⬡ for polygon, ╱ for line)
- Filled color dot (`atlas_color ?? '#22d3ee'`)
- Name (truncated at ~20 chars with ellipsis)
- Optional `×` on hover (alternate delete affordance besides drag-to-trash)

### 13.2 Interactions

- **Left click**: `selectedElementId = zone.id`, navigates to element-detail in middle pane. Zone outline gets selection highlight on canvas.
- **Right click**: context menu — Rename, Duplicate, Edit shape, Delete.
- **Drag**: drag-to-trash zone (same drop-zone pattern as pins from Bout SMK-10). Drop on trash = `deleteZone(id)` cascading marker tombstones per DESIGN_ZONES.md §6.2.

### 13.3 Strip layout

Horizontal scrollable strip, ~32px tall. Selected zone's chip gets a stronger border + slight scale-up. CSS subscribes to `data.elements` changes — chips appear/disappear when zones are added/deleted in another flow (drawing, element-create modal, deletion from element-detail).

If the chip strip ever grows too wide for the canvas width, it horizontally scrolls. Future: overflow chip "+N more" opening a picker (deferred).

---

## 15. Map styles: a map drawn from its own zones (1.53)

Titus's lead (2026-10-17). This section holds the decisions.

**The line**: the stored shape is the meaning; the look is the renderer's reading of it. Jitter, patterns, shore bands, paper and lettering are computed at render time from the zone's points and its kind, never stored. Choosing a style writes one field on the Map and nothing else. Never in scope: brushes, a symbol library, painted relief, a base-map painter.

- **The kind** (2026-10-17): read from the zone's **subtype**, trimmed, case-insensitive (`zoneKindOf`, `core/map-ink.ts`). Areas `Landmass`, `Sea`, `Lake`, `Range`, `Forest`, `Marsh`, `Desert`, `Territory`; lines `River`, `Road` (`Route`, `Path` read as roads), `Wall`, `Border`, `Coast`. A subtype written `Class: kind` is tried by its halves, the class first (2026-10-18: Blood Meridian's "Border: treaty line" draws as a border). Any other subtype draws exactly as on a Plain map. The supertype carries the shape (DESIGN_ZONES §1.5); `role` is the author's own words and no style reads it. The zone form (behind More, where a drawn shape's name is asked) offers the kind words on the subtype (a datalist), never requires them.
- **The style** (`atlas_map_style` on Map, a wire extension, ATLAS_FIELDS; null = Plain): `ink` (Ink on parchment), `atlas` (Modern atlas, 2026-10-17), `hatched` (2026-10-17). A preset is a table per kind: stroke, fill, a pattern, shore bands, a wobble, a region (`land` or `water`) and whether a line clips to land. The **Map style** row sits on the map's page under Background colour. An unknown value reads as Plain. On an imageless map (§4.2) the flat canvas takes the style's sea and edge when the map has no `background_color` of its own; on a map with a picture the picture is the ground (`overPicture`): the zones keep their ink, patterns, lettering and names, and cover nothing (land and water lose their fill and shore bands, a pattern its tint), so Blood Meridian's territories, borders and roads draw over its relief, and an Ink landmass never paints paper over a photograph. World styles (DESIGN_ZONES §5b) do not override a styled kind: the style is the register.
- **The ink holds still**: `inkPoints` is seeded midpoint displacement keyed to each segment's endpoints in world coordinates, never a vertex index, so a redraw, a pan or an inserted vertex elsewhere leaves the rest of the coast alone, and zooming in keeps every coarser ink point (`tests/unit/map-ink.test.ts`). The bulge side is taken from the endpoints in one fixed order, so an edge two zones share draws as one line whichever way each runs it (G5). Re-inked on `zoomend`. A zone being edited draws its stored points plain, so the handles sit on them.
- **The renderer** (`ZoneOverlay`): patterns are `<pattern>` defs in the zone renderer's own svg, one per shape and colour (`inkPatternId`); shore bands under a landmass; `applyInkOrder` stacks seas, land and shore, areas, plain zones, lines, names. A river is cut to land (`clipLineToLand`, `ZoneGeometry.ts`): inside some landmass (anywhere, with none on the map), inside no sea or lake, against each region's outline as drawn at this zoom; a river with no land under it draws whole. The cost is bounded (G2): each ring's edges sit on a 64 x 64 grid, a segment tests only the edges near it, land is carried between outlines, and the overlay keeps the inked regions while the zoom and the regions' shapes stay the same. After Plain the zones take their plain order again (`applyPlainOrder`, G4).
- **Names**: an area's name sits at its pole of inaccessibility (the point farthest inside), in the style's lettering (`.atlas-map-style-<id>`, a face per kind); a line's name runs along it on a `<textPath>`, left to right. Both join the density layer (§11.6): metrics per label face, cached per map; a name along a line tries five shares of the line, middle first, and drops when an area name or a pin is in the way.
- **Pins** on a styled map print in its ink (one `atlas-map-ink` class on the container, the icon filtered, so it still carries its type); on Hatched in a washed sepia (2026-10-18).
- **Trace** (DESIGN_ZONES §2.5): a drag lays a stroke instead of panning, always under a finger and by a switch on the strip for a mouse; on release the stroke is read in even steps of 2 screen px (a quick finger leaves a sample every ten, and an average over those cut a bay's headlands off) and `simplifyStroke` (a five-sample moving average, then Douglas-Peucker at 2 screen px) puts its points into the ordinary draft, whose name is then asked on the map. A click still places one point, and so does a press that moves under 8 screen px. Each vertex is a Marker file, so the point budget is the design: about 90 points a stroke at most (the tolerance grows by a quarter, twelve times at most; a hatching of 120 turns keeps them). It was 60 points at 3 px until somebody's ragged west coast came back smooth. The container takes `touch-action: none` meanwhile, so a finger's drag is the stroke's; what a second finger, a cancelled stroke and the map's edge do to it is DESIGN_ZONES §2.5.
- **Not taken** (from the design tables): the pin ring and dot, the wall's ticks, the sea's rhumb lines. EB Garamond is not bundled (Georgia stands in). **Later, only when asked**: "Download as picture" with a key box; never "set as the map's picture".
- **Guards**: `tests/e2e/map-ink.spec.ts` (the style row, Plain restoring, rivers ending at the coast, a name sliding clear, capitals never over a pin, a hatched map), units `map-ink`, `zone-clip-to-land`, `map-label-along`, `zone-label-pole`, `zone-trace-simplify`.

## 16. A laid-out map: its recipe, its ground and its hand Pins (1.123.16 to 1.123.18)

Since 2026-11-09 a layout method (the SDK's `trailByPlace`) places every element of a world as a Pin on a Map, with x, y and z, and writes its recipe on the Map as `x_layout` (`{ method, settings }`).

- **The recipe's shape** is read in one place, `core/layout-recipe.ts` (the SDK's shape, one for every tool, agreed 2026-11-09): `settings.ground: { map, width, height, name? }` names the ground Map of the same world, `settings.margin` the band the layout's frame adds on every side. A ground pin plus the margin is the layout point, on the standard's bottom-left axes, no flip.
- **The card** (1.123.16, `middle/layout-card.ts`): the recipe on the Map's page reads as a read-only card (the method, the ground map's name, how Atlas draws it) with the recipe as written in a fold; a non-Map keeps the generic row. Atlas never writes the recipe.
- **The ground** (1.123.17, `tabs/right/layout-underlay.ts`): a laid-out Map with no picture of its own draws its ground under its pins, at `[margin, margin]` to `[margin + width, margin + height]`: the ground's picture (url or local), then the ground's zones as faint lines and areas in the zone default colour, in their own pane (`atlasBgUnderlayPane`, z 190: above the flat backdrop, below zones, grid and pins), never pressable. A Map with its own picture keeps it. The background key carries the underlay, so an edit to the ground's picture or zones redraws the open tab. The card and the canvas read the same rule (`layoutUnderlayFor`).
- **Flat**: depth and each Pin's z are kept and not drawn; a tilted view waits on its own design.
- **The way back goes when every Pin moves** (1.125.100): `x_layout.settings.origin` says where the method's 0 lies on the Map, so a Pin less `origin` is the method's own point. Two acts here change every Pin of a Map by no whole shift, Flip pins and zones (`map-flip.ts`) and the scale onto a first picture (`map-attach-scale.ts`): each takes `origin` off first (`withoutLayoutOrigin`, `core/layout-recipe.ts`), before the first Pin moves, and leaves the rest of the recipe as written. Atlas writes no `origin` yet. Guard: `tests/unit/layout-origin.test.ts`.
- **A Pin placed by hand** (1.123.18, the map-space profile's rules 8 and 10, schema-dist serial 110): a layout map is exactly a Map whose `x_layout` has a non-empty string `method` (`layoutMethodOf`, no trim; `"hand"` is a board). Every place a person places or moves a Pin on a layout map writes `x_hand: true` in the same write (`handMarkFor`: a tap, Create here, a drag from the list, a marker drag; `handMarkForPinEdit`: x, y or z typed on the Pin's page), the Map read at the press, before any await, so a re-lay keeps it; on any other Map nothing is written, and a rescale onto a new picture or a map flip is no hand move. On the Pin's page `x_hand` exactly `true` is a card (`renderHandCard`, three sentences: laid out, a board, plain) with the field's own ×, never a field to type into; the × stores null, which the profile reads as the method's.
- **Guards**: `tests/unit/layout-card.test.ts`, `tests/unit/layout-underlay-apply.test.ts`, `tests/unit/layout-hand.test.ts` (the profile's 17 layout cases replayed, and a census: every `createPin`/`updatePin` call carries the mark or is a named machine move).

---

## 14. Sign-off

This doc is the source of truth for the map subsystem foundation. Bouts execute against it. If a decision proves wrong during implementation, the doc gets updated FIRST and then the code follows — never the reverse.

Companion file: `tests/fixtures/map-worlds/` holds the JSON fixtures.

When all bouts ship and the schema motion lands, this doc transitions from "active design" to "reference."
