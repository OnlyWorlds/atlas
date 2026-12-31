# Atlas — Sharing Design

**Version**: 1.4 (2026-06-12) — **BACKEND LIVE**; contract v0.3 as-built; critical pass closed (disclosure scrub, scheme allowlist, publish-flow hardening)
**Status**: S1+S2 shipped; S4+S5+viewer built; **Anchor's `ow/sharing/` slice BUILT + DEPLOYED** (2026-06-12, live-probed: envelope/401/CORS all match). Contract **v0.3** = the as-built shape: slug-addressed PATCH/DELETE, locked error enum, **quota 20/account**, purge-by-URL. Critical pass: **payload markdown is disclosure-SCRUBBED at build** (`scrubMarkdownForPayload` — non-included `ow://` ids never reach the wire; §5.1 render rule stays as defense-in-depth) · markdown link hrefs are scheme-allowlisted (no `javascript:` XSS in public renderers) · compact cards are identity-only incl. no image · delete-while-published revokes first · stale-mirror recovery on `not_found` · in-flight guards on republish/revoke. Remaining backend-free queue: S3 themes · map block (design conversation first — D3) · element-collection · drag-reorder · share-room list-reconcile.
**Related**: `DESIGN_KNOWLEDGE.md` (the foundation Sharing consumes), `DESIGN_SHELL.md` (rooms), `DESIGN_WRITING.md` (narrative authoring), `SHARING_CONTRACT.md` (v0.3, as-built)

> **Supersedes the old `DESIGN_PUBLISHING.md` (now only in git history).** That doc was built on the dead write-tool prototype's assumptions (atlas = thin client, reuse the old showcase API as-is, one-showcase-per-element, opaque `showcase_config`). Nobody used the prototype; nothing to migrate. We start fresh — Anchor builds whatever Django model the design needs.

---

## Vision

Atlas is primarily a local private editor — but every worldbuilder wants *some* way to share. Sharing serves **three intents** (an axis independent of *content shape*):

- **Show** — social, ephemeral, public. "Look at this character / this history / this world!" Low effort, appreciation-oriented.
- **Reference** — functional, selective, audience-specific. "Here's what your party knows." DM → players; collaborator handoff. Defining trait: *deliberate partial disclosure*.
- **Publish** — permanent, curated, styled, a *destination* you'd link from a bio. The world bible, the published novella.

**Content shapes** cut across all three: a single element, a collection, a long-form narrative (reading experience), a map, or a Circle's compiled knowledge.

---

## Two Surfaces

- **Atlas = author + manage.** Compose pages, pick elements/fields, write prose, style, publish, manage existing shares. Sharing is a room; atlas is the everything-tool.
- **A dedicated viewer tool = consume.** A lightweight read-only web app that renders shared pages, **lifting atlas's existing renderers** (element detail, Leaflet maps, narrative reading, the context graph). Cheap to build precisely because atlas already wrote every renderer. Atlas stays editor-shaped; the public experience stays reader-shaped.

The viewer is a **first-class pillar**, not an afterthought — the moment a shared page needs interactivity (clickable map pins, cross-linked elements, a reading experience) you're running a read-only world browser, which atlas already is.

---

## Taxonomy

Everything is a **page**. Pages differ on one axis: **how they're sourced.**

| Kind | Intent | Source | Live / snapshot |
|---|---|---|---|
| **World Showcase** | Publish | the world itself (curated front door) | **live**, auto-updates, **one per world** — ⚠ DEFERRED to post ow.com rebuild (Anchor review §3.1); v1 showcase = a frozen page you republish |
| **Page** | Show / Reference / Publish | hand-composed blocks (elements, prose, map, narrative, **Circle**) | **snapshot** (frozen = safe), quota'd (20/account, contract v0.3) |

- **Frozen = the safety feature.** A snapshot page never leaks the DM's later prep edits to players holding the link. The research is emphatic this matters.
- **The Circle block collapses "Reference pages" into the general model.** "Publish for the party" = a Page containing a **Circle block** (a knower's compiled knowledge, from `DESIGN_KNOWLEDGE.md`). So there's no separate "Circle Reference" page kind — just a Page with a Circle block. Two page kinds, one block set.
- **A shared story** (book/novella) is a Page whose main block is a narrative rendered for reading — not a separate top-level thing.
- **Quota**: 20 active pages per ACCOUNT (as-built; revoked don't count). The World Showcase question returns post-rebuild.

---

## The Block Model (the display sublanguage)

Goal: **wide perceived freedom through few, opinionated blocks** — never a freeform CSS canvas (the World Anvil trap). A page is an **ordered single-column stack** (responsive by construction, impossible to break); each block picks from a small **layout menu** (no arbitrary positioning).

**~8 block types** (✅ = built):
1. **heading** ✅ — section structure (+ future auto table-of-contents)
2. **prose** ✅ — rich text (the workhorse; one block, not five)
3. **element-card** ✅ — binds to a world element; choose visible fields; variants (compact / full; tile later)
4. **circle** ✅ — a knower's compiled knowledge, FROZEN into the payload at publish (the Knowledge bridge; conventions in DESIGN_KNOWLEDGE)
5. **element-collection** — binds to a *set* (a Collective, or a filter) → gallery / list / table (one dataset, chosen framing)
6. **map** — embeds a world map with *selected* pins/zones (⚠ design conversation first — only `image_url` maps can publish; local-media images never leave the folder)
7. **image / gallery** — single image or lightbox grid
8. **callout** — icon + text + one accent background · **divider** — section break

**~6 theme tokens** (combinatorially huge range, zero broken output):
accent color · font *pairing* (a vetted pair, not individual pickers) · light/dark · spacing density · cover image · layout width.

**Beautiful-defaults principles** (from research — GitBook/Gamma/Carrd/Notion):
- Curated palettes & font-*pairs*, never raw pickers; system derives the full type scale.
- One density knob → all spacing. No per-element sizing.
- **Content and theme fully separated** — swapping a look never touches content.
- Single-column stack as the layout engine; columns only as a constrained 2-up wrapper if at all.
- Semantic blocks auto-populate (an element-card fetches its own image/fields).
- **No raw CSS** in v1. An "advanced" escape hatch is a far-future maybe, never the path.

OnlyWorlds-themed throughout (lowercase, cyan accent, glass panels) by default, with the tokens letting a user make it *theirs*.

---

## Snapshot vs Live

- **Pages = snapshot.** Frozen at publish. Republish to update. Safe for Reference (no leaks). Self-contained.
- **World Showcase = live.** Renders current world data. Always current. The curated public home. *(⚠ DEFERRED to post ow.com rebuild — Anchor review §3.1: live re-resolution on the hottest URL is the riskiest piece on current infra. v1 showcase = a frozen page + the republish button. `is_live` stays reserved in the schema.)*
- **Field surfacing** (from a knowledge entry or an element-card's chosen fields): copied/frozen into a snapshot at publish; retrieved at view-time for the (future) live showcase.

---

## The Viewer Tool + Delivery (Cloudflare — verified)

A new dedicated tool, deployed to a subdomain (e.g. `show.onlyworlds.com`). Verified feasible against current Cloudflare docs:

- **Path-based deep links, cold-loadable.** `show.onlyworlds.com/<id>` or `/<world-slug>` via `_redirects` `/* /index.html 200` (rewrite, not redirect — URL stays, SPA router takes over). No hash routing.
- **Custom subdomain** works as a Pages custom domain (onlyworlds.com is already a CF zone).
- **Custom slugs** — `show.onlyworlds.com/<your-slug>` with a uniqueness check at publish (small Anchor addition: a unique slug field).
- **Link previews / SEO** — a Cloudflare **Pages Function** injects per-page OpenGraph `<meta>` server-side (Discord/Twitter/Google unfurls), which a pure SPA can't do. The description is the page's first prose (plain text, cut at a word near 200 characters) and `og:image` the first picture a reader meets (a card showing its image, a collection member's, a map's; https only, `summary_large_image`); a page without either keeps the intent line and no image. `_routes.json` excludes `/assets/*` so static assets stay free/fast.
- **One deployment serves both** static SPA shell (client fetches page data live from the OW API) **and** dynamic per-path meta. Supports both frozen-snapshot and live-showcase models.

Recommended architecture: **Pages + a thin Function** (static SPA + edge meta-injection). Standalone Worker is overkill unless we outgrow Pages.

---

## Knowledge Integration

The **Circle block** is the bridge to the Knowledge foundation:
- A Circle block on a Page renders everything a Circle holds (compiled known-view → blocks).
- **"Publish for this Circle"** (from the Knowledge room) auto-derives a Page pre-filled with that Circle's compiled knowledge + optionally a map showing only its known pins. The DM's core flow.
- Knowledge is an **optional source** — Show/Publish pages (full element-cards, no partial disclosure) never touch it. Reference pages lean on it.

---

## Partial Disclosure (the DM use case)

- **v1 baseline (beats most incumbents):** per-element selection + per-field visibility, published as a **snapshot**. Because a snapshot contains only what you chose, cross-links to non-included elements render as plain text — **permission chaining for free**, no leak. Field-level granularity is something even World Anvil lacks.
- **Deferred** (OW's to own, post-v1): graduated visibility (Foundry's "see the pin exists, not its contents"), live reveal-by-group, graduated map fog. These build on the Knowledge foundation + the live model.

---

## Research-Informed Steal / Avoid (summary)

**Steal:** LegendKeeper's per-share-target URLs + free unlimited read-only guests; Kanka's permission-chaining (hidden link auto-hides); GitBook/Gamma's preset-themes-not-CSS; Obsidian's hover-previews + auto-backlinks + selective publishing; stable slug/ID permalinks from day one.
**Avoid:** World Anvil's three overlapping disclosure systems, silent-failing CSS, title-derived URLs that break on rename, paywalled basic privacy, overwhelming onboarding; Notion's too-few-controls genericness; Kanka's whole-campaign-only public sharing.

---

## Decisions — the 5 calls, CLOSED (a design conversation)

Settled with Titus from the sharing phase brief (the decision record, now only in git history); flexible if building proves any of them wrong, but all five survived the S1/S2 build:

1. **Page storage = lean hybrid.** A page is a Narrative `subtype: "page"`. Composition lives in atlas-local fields: `atlas_page_blocks` (how this machine sets the page, #74) + `atlas_page_refs` (flat element-id mirror — keeps element-card bindings safe when ids change; the re-key kernel's `rekeyBody` also walks `atlas_page_blocks` raw, and `blocksOf()` heals nested ids positionally) + `atlas_page_intent` + `atlas_page_theme` (reserved). The canonical `story` field carries the page's text, a **plain-markdown compilation** of the blocks regenerated on every blocks save — synced + readable on other devices/tools, and read back where somebody else changed it (#74). The published artifact = a frozen snapshot in Anchor's Django model (`SHARING_CONTRACT.md`). *(Resolves the call-1 wrinkle: an unpublished page's composition lives only in the local element file; the snapshot is born at first publish.)*
2. **v1 authoring = minimal-blocks.** Builder UI from day one with three blocks (heading / prose / element-card); the architecture is block-shaped from the start, so the set grows without a prose→blocks migration. Page prose runs **NO mention-derive** — mentions render chips (presentation) but never write Involves fields; a page's element bindings are its element-card blocks. The third narrative kind is sealed via `core/narrative-kind.ts` (story / knowledge / page — writing tree, promote, and setup heuristics all exclude non-story kinds).
3. **Backend contract** → `SHARING_CONTRACT.md` (global slug namespace, api_key+PIN auth, payload schema derived from the as-built block model).
4. **Revoke = tombstone.** Content deleted, slug retained, URL serves "no longer shared". Owner can republish to their revoked slug.
5. **Showcase = a Page flagged `is_live`, unique per world.** One model, one endpoint set, one viewer code path (live = server-side re-resolution of the same envelope).

## Decisions — release sheet, CLOSED (2026-07-03: Titus and the team)

1. **B6 — pin disclosure is STRICT BY DEFAULT** (supersedes the earlier full-fields call). An included map pin ships its element as name/type/description (+ image) only; the author opts specific pins into the full profile via the per-pin `full` toggle (`MapBlock.fullPinIds`, healed alongside `pinIds` on id-swap, fails toward LESS disclosure). Trust rationale: a DM whose secret prep leaks once never comes back. A card/collection's separate disclosure still unions in — a map never downgrades a deliberate card choice.
2. **B5 — republish re-snapshots EVERYTHING, charts included.** Pages never update without an explicit republish (already true); republish means "publish the current state of this page" uniformly across block kinds (prose, cards, circles, charts). Confirmed by Titus.
3. **B1 — edited-since-publish reminder.** `atlas_page_pub.content_sig` (cheap hash over name/blocks/theme/intent, stamped at publish + republish) vs the live page → amber dot in the Publish section. Signature, not timestamps — the pub-mirror write itself bumps `local_updated_at`. Since 1.164.0 over the blocks as they are shown (#74).
4. **B3 — a dangling block renders NOTHING on the public page** (and in the preview, which must match it). "(missing element)" was author-debug info; the author still sees the block in the builder's edit rows. Applied in both renderer copies (atlas share-page-render + show).
5. Duplicate-page mint fixed: knowledge-room "create page →" opens the existing page carrying that knower's circle block instead of minting again.
6. **What a page shares, before Publish (1.125.13).** The Publish section lists, above the address input (or above Republish), what the next publish sends: one row per element whose payload entry sends a field or a picture, one part per block that sends it (a card, a pin on a map, a collection), each with a press that opens that block's editor through the same path as "Edit block"; then the elements sent by name and kind only, then one line for maps, links, charts and circles where the payload holds them. The rows come from the payload (`pageShares` in `src/core/share-payload.ts`), never from `block.fields`; a field two blocks send is listed under both. The list keeps in step on every data tick and when the charts load, replacing only its own node. In the same release a pin sends its element only when the pin itself draws on its map (`frozenPinTargets`): a pin on a map with no published image, a hidden map, a pin with no place, or a pin whose `map_id` is another map (it moved; the map editor lists only this map's pins) sends nothing. A page Publish refuses (hidden or proposed) shows no list. Guards: `tests/unit/share-payload-shares.test.ts`, `tests/integration/share-room.shares-list.test.ts`.
7. **The payload carries only what the page draws (1.125.14, conv. 195).** What the server says about an element (`world`, `created_at`, `updated_at`, `change_seq`, who wrote it and through which door, `hidden`, `known_of`, `x_served_trimmed`) is no card field, and neither is a published profile's key (`x_room_of`, `x_report_answers`, `x_identity_key` and the rest of `isProfileField`; a person's own `x_` field still is): the checklist does not offer it, a ticked card does not send it, a Full pin does not send it. A card whose element is left out (hidden, proposed, missing) is dropped from the payload's `blocks`, where it used to stay and name the element's id and its ticked fields; decision 4 already drew nothing for it, so no page looks different, except that a page whose every block is left out now reads as an empty page does ("This page has no content yet." in Atlas's preview, "The author hasn't added content yet." on the public page). `change_seq` is on older files only: a pull no longer writes it. A card that stays ships `fields` cut to what its entry holds, each once. A carded pin's `map_id` and a marker's `zone_id` are read as the links they are, so they go out as names, never ids. Guard: `tests/unit/share-payload-wire.test.ts`.
8. **A world with ids written by hand keeps only plain links in a page's text (1.125.16, conv. 196).** Atlas and onlyworlds.com make every id in one form, and the address rules read no other. A folder made by hand can hold `"id": "wren-the-traitor"`, and the editor writes a mention of that element as `ow://character/wren-the-traitor`, which the scrub's two passes did not read: the link, with the id of an element the page left out, stayed in the page's data. In such a world the scrub now keeps a run only when it is `ow://`, a type word, a slash and the id of an element on the page, an address the rules read whole, or a prefix with nothing after it; every other run becomes its label, or nothing when it stands bare. The scrub reads the ids of the whole world for this, the hidden and the proposed too, since those are the elements a page most often leaves out. The cost is taken on purpose: in these worlds a link on the page that carries anything more (a type word in capitals, the site's address, a query) becomes its label as well, and where a hand id holds a space or a `)`, or ends in a full stop or another closing mark, no link in a page's text is kept at all, because no reader can tell where a link to that id ends. A world of ordinary ids is untouched but for one case the whole-world read mends: a hidden or proposed element whose id is the capitals twin of an id on the page was read as its twin, and is now taken out.

---

## Build Phases

- **Phase 2 (after Knowledge):** World Showcase + Pages, the block/token builder, snapshot publish → Anchor's Django model → clean URL + custom slug, the viewer tool, a Sharing room in atlas (list/manage, copy link, republish, revoke, preview-as-visitor).
  - **S1 + S2 SHIPPED**: share room (`#/w/<id>/share[/<pageId>]`, legacy `/publish` aliases), page CRUD (create-with-unique-name, rename, intent, delete-with-confirm), block builder (heading + prose + element-card; one-block-at-a-time editing; reorder/delete; TipTap prose via lazy `share-editor` chunk; per-field disclosure checklist on full cards), **visitor preview** via the portable `share-page-render.ts` (the Track C seed), sync round-trip test-locked (`sharing-sync.test.ts`: id-swap heal + strip + pull-overlay).
  - **PAYLOAD + S4 SHIPPED fakes-first**: `core/share-payload.ts` (`buildPagePayload()` — §5 wire shape, schema_version, disclosure tokens, dangling-ref drop, refs-mirror healing; 9 unit tests) · visitor preview now renders **from the payload** (`renderPayloadPage` in share-page-render — author preview ≡ served page; prose `ow://` to non-included targets renders PLAIN TEXT via `renderProseFragment`'s `unresolved:'text'` mode) · copy-payload button (`data_object`) · **publish section** (slug input w/ `suggestSlug` + local validation · publish / republish / revoke · `atlas_page_pub` mirror field for offline display · gated: api-linked worlds only) · `src/sync/sharing-client.ts` (typed §4 client, error-code enum mapping) · `tests/msw-sharing-handlers.ts` (stateful fakes encoding contract v0.2: slug rules + reserved list, global uniqueness, own-tombstone revival, quota 10, slug immutability, 256KB cap, admin_locked) · 15 integration tests. **Backend integration = point `SHARING_BASE_URL` at Anchor's base path.**
  - **Next** (S3 themes + S6 collection + S7 map + drag-reorder + list-reconcile all SHIPPED; backend LIVE; every designed v1 block built): image/gallery + callout/divider blocks (nice-to-have) · then the UI pass. **Map block decisions (D3 closed with Titus)**: image_url-only, self-host messaging, static renderer (no Leaflet in viewer), per-pin include-checklist defaulting all-on, hover = identity only (fields stay card-gated), zones/markers out of v1, Phase-3 fog builds on this shape.
  - **Map zones SHIPPED with per-zone curation (2026-07-20 — post-launch, Titus's "no zones in share page!" find + his "per-zone option, yes")**: the map block freezes zone overlays alongside pins, curated by a per-zone include-list. **`MapBlock.zoneIds?: string[]`** mirrors `pinIds` exactly: ABSENT = all zones on the map (friendly default + legacy blocks that predate zones); PRESENT (even empty) = exactly those zones. Initialized to all the map's zones at block creation (`addMapBlock`), so new zones never auto-join a curated map. Joins the refs mirror (`pageRefsFor`/`blocksOf`, count-aware, healed on Route-2 id-swap after the pins — legacy absent blocks consume zero zone refs, keeping the flat mirror aligned; unit-locked). Builder: a per-zone checklist with all/none, mirroring the pin checklist, shown only when the map carries zones. Freeze → `PayloadMapBlock.zones[]` (name + shape + %-normalized polygon/line points; `ref` only when the zone element is itself included — the pin disclosure rule). Geometry compiles from markers (the only spatial truth — DESIGN_ZONES §1), shape via the shared `getZoneShape` helper (builder/payload/canvas cannot diverge), degenerate geometry drops (<3 polygon / <2 line points). Renderer: one `%`-space SVG (`non-scaling-stroke`) under the pins in `renderMapView`, so builder and served page share the path. Openable zones (included element) are keyboard-operable (tabindex + Enter/Space, mirroring pins). Additive — old payloads/viewers ignore the field; **show viewer re-lifted** (render + parse + styles + a11y/NaN guards; the include-list is applied at freeze so `PayloadMapBlock.zones` is unchanged — show needed no further change). Closes the D3 "zones out of v1" deferral, now with the same per-item disclosure control pins have.
- **Phase 2.5:** the Circle block + "publish for a Circle" bridge.
- **Phase 3:** live reveal-by-group, graduated map reveal, depth-aware disclosure, theming polish.

---

## Conventions (extends the global list; continues from DESIGN_KNOWLEDGE's #72)

- **#73 — Page = Narrative `subtype: "page"`, third narrative kind.** Classification is `core/narrative-kind.ts` (`story` / `knowledge` / `page`) — any surface consuming "narratives" decides which kinds it means through this seam, never ad-hoc subtype checks.
- **#74 — The text is the page both have; the blocks are how this machine sets it.** Every blocks save goes through `pageBlocksPatch()`, which writes blocks + refs mirror + the compiled `story` in one patch. The blocks never sync, so `story` may come back changed by somebody else, another device or another tool, and `blocksOf(page, elements)` lays the blocks along it (`src/core/page-text.ts`, pure, 1.164.0): the text is right about what is said, the blocks about how it is shown. Nobody is asked anything, and nothing is written on reading.
  - **The rule.** Text and blocks that agree give back the very same blocks (one comparison; line ends and white space at a line's end are no change). An absent or empty text says nothing: the blocks stand. Otherwise, by paragraphs: a heading or prose block whose paragraphs all stand there together is kept, moved or not; a card, circle, collection, map or chart is found by its line, by name first, then between the same neighbours, then in order; what belongs to no kept block is prose where it stands, with the id of the one prose block that stood there; as many `#` lines as there were headings in a place are those headings, changed; a block that writes nothing stays after its neighbour. Every paragraph of the text is shown exactly once.
  - **A changed name or another card.** Each block with a line keeps in `said` the name that line had at the last save here (local like the blocks, left out of the payload and of the content signature). A line that says neither that name nor the element's name of now is still that card, somebody renamed it, unless another element of the world has the name: then somebody turned the card to that element, and it is not written over. A page not saved since 1.164.0 has no `said`: there a line whose name another element has, of any type, is somebody's other card (text, where several have it), also where the block's own element is gone, and only a name nobody has is a rename; else it reads as it always did.
  - **A card where there are no blocks for it** (another person's machine, or a card they added to a page of mine): a paragraph that is exactly an element card's line, whose name one element of the world alone has, is that element's compact card. A name two share, a hidden or a proposed element (`isHiddenMark`, `handsOnAsProposed`), the page itself, and every other kind of line stay text.
  - **Published**, a line of a card's form in a text that names nothing but hidden or proposed elements is left out, as such a card is (`withoutLeftOutLines`, `src/core/share-payload.ts`).
  - **While one is writing** (`share-room.ts`): each save is a change of the blocks as the page in the file reads, inside its lock (`editBlocks`), so what the list has not heard of yet is kept. What somebody else changed is drawn round the open editor, whose row is never touched (`renderRound`).
  - **In the open text** (`src/middle/share-open-text.ts`, `src/core/page-merge.ts`, pure): three texts are laid against each other by paragraph, with the search a page is read with: the page as the text was opened from or last written to, the page of now, and what is typed. A paragraph one of the two changed, added, moved or removed is as they left it, and nobody is told. One both changed differently is there twice, theirs first and mine right after it, and only then "Somebody changed this text while you were writing. Both are here." stands over the block, in sight all along it. Both added at one place: theirs first. The same change: once. One removed, the other changed: the changed one stays, and that is said too where the one who no longer has it wrote something else, since it may stand in that. One I changed or moved and they moved stays once, where I have it; one that one removed and the other only moved is gone. In a list each point is laid along for itself (`src/core/page-units.ts`): its line with whatever is indented under it, whatever its number and mark are, also where the list stands right under a paragraph; where both changed what is under one point, that is laid along by the same rule, level by level (twelve at most). A list put together keeps my mark and my line ends (tight or loose), its numbers run on from its first, which is as whoever changed it left it, points in a row that both changed stand as all of theirs, then all of mine, and no paragraph of theirs comes between it and the points I went on in it with. Where a list's numbers don't run on, in any of the three (years), a point's number and sign are part of what it says; one who corrects the number and one who changes the words both have their way. A quote and a table are one paragraph; so are fenced code, an HTML comment, `<pre>` and `<script>`, from their first line to their last whatever stands in them, and these, a quote, a heading and a rule are each their own with an empty line beside them or none.
  - **One block, one editor.** The result stays in the block that is open, with its id: what they changed is made in the editor itself (`src/middle/prose-take.ts`), each paragraph and each point on its own and in a changed one only from its first word that differs to its last (in code and a block kept as typed line by line), so the caret and the line it is in stay where they are; where the editor would not say all of the text then, it is drawn anew, the caret among the same letters (`src/middle/prose-caret.ts`). Undo and redo never take away a word of theirs (`src/middle/prose-undo.ts`): each time something comes in, all that can be undone and redone is gone through off the screen, and at the first step that would touch theirs undo, or redo, ends; what is typed later can be taken back. It is made as it comes down (`meet`: the file is asked, nothing is written) and once more in the lock of each save (`saveText`); while a word is composed or a menu is open both wait, but as the page is left or the text closed it is written at once, theirs with it, and only the editor goes without. What they put before or after the open text is a block of its own, unless I added there too. A card or a map they put inside it is its line while the text is open, and the block it was once it is closed (`asClosed`); a text emptied and closed is gone, and such a card stays.
  - **An editor's own way of writing** ("* a" as "- a", a list with empty lines between its points with none) is no change of anybody's (`src/core/page-forms.ts`, `learnWritten`): each part of the text is known by what the editor writes of it, given that part alone, and all that nobody typed in is saved byte for byte as it stood, with what lay between. A list's points have the numbers the editor shows and the sign the file has (`1)`), typed in or new. Several paragraphs the editor made one of stand for all of them, in their order, or for none; what can't be matched is saved as the editor writes it.
  - **An open heading** is written over its block only while that says what it said at the opening or what was last written here (`writeHeading`); otherwise theirs stays and mine is a heading of its own right after it (or where it stood, its block gone), with the line between the two.
  - **A write that fails** loses nothing: at Done the text or heading stays open, and whatever else was asked waits; a text left for another page is open again, as it was typed, when one comes back (`unwritten`, for as long as Atlas is open). What is kept is what was typed and the page it was typed on, as one (`leftAs`), so what somebody else wrote meanwhile is met like any change. Beside Done it can then be given up, asked once; in a world that is view-only by then it can be copied.
  - **Bounds.** The text is untrusted: the search is a table of at most a million cells, past that a walk of bounded steps; what it leaves unfound is prose, never lost.
  - **"Edited since publish"** (`editedSincePublish`) signs the blocks as they are shown. A page whose text agrees is signed over its stored blocks as before, so a page published earlier says nothing new; one published with no blocks here was signed without its text, and that alone says no edit.
  - **Both changed it before a sync** (1.166.0). The page's file keeps what OnlyWorlds had of the text from its first change here (an object under `atlas_baseline_unknown`, `src/core/page-base.ts`; ATLAS_FIELDS.md). Where a push or a pull finds both changed and the two copies differ in nothing but the text, `SyncEngine.layPage` lays the three together (`mergeWhole`: `mergeOpen` with nothing round it), writes the result over OnlyWorlds' copy as the baseline, only while the file holds the stamp and the text it read (`layStory`), and sends it with `If-Match`; under either policy, with no row and nothing asked. A paragraph both changed is there twice, theirs first, and one line says so with the way to the page. While a push of the page has no answer (a broken line, a timeout, a 5xx; `sent`), OnlyWorlds' text is compared whole and with nothing else:
    - it is a text that was sent: that push landed, and the text is what both begin from;
    - OnlyWorlds' copy stands on the stamp it had: nothing landed, and the edit goes as if none had been sent;
    - anything else: nobody can know what of this copy is in it, so a row asks, under **both** policies. The very text both began from counts here when its stamp moved (somebody may have put back what the push took out); only where it is what this copy says by now is there nothing to ask.

    Every update of a page goes through one place, which writes the note before it sends (`src/sync/page-sends.ts`, round the client an engine and Make online hold): the push, its resend after a 412, Keep this copy, Make online's upload. An answer that says the text wasn't taken (a 4xx, a 412, a proposal) drops the note, but for a 412 that brings the very text sent: a line can deliver one push twice. A guess by paragraphs was tried and read out again: each reading found a page it lost or doubled. What it costs, by the three-person dice, where one round in four may lose its answer: 303 lost answers, 92 questions; with none lost, none. Under review it asks, as any element does, where what both began from isn't known: a page last synced before 1.166.0, until its next stamp or landing here, also when it was first changed after the update; one an older Atlas on the same folder pushed; another tool's edit that left no stamp or was the first since the last sync, a text OnlyWorlds stored otherwise than it was sent; and where another field differs or a proposal waits. Asking is the review's: under local wins such a page goes over the other whole, as any element does, and only one whose last push had no answer, and that differs in nothing but its text, waits there too. 500 paragraphs, some changed on each side, take 20 to 45 ms, and 61 ms where one side rewrote them all. A scene and a knowledge entry keep their own choice.
  - **Not solved.** Two people who change a page's name and its text ask, since only the text both began from is kept. A paragraph or a point is the least that is told apart: two people in the words of one point have it twice, with what is under it. A paragraph moved and changed in one go reads as another one.
  - Guards: `tests/integration/page-two-saves.test.ts` (two real folders, one OnlyWorlds, by hand and by dice; `PAGE_DICE` sets the runs), `tests/integration/page-three-hands.test.ts` (three, by dice, with paragraphs put back), `tests/integration/page-two-saves-edges.test.ts` (a refused send), `tests/unit/page-merge-whole.test.ts`, `tests/unit/page-text.test.ts` (the rule, dice, the bounds), `tests/integration/page-two-people.test.ts` (two folders and a sync), `tests/unit/page-merge.test.ts`, `tests/unit/share-open-text.test.ts` (dice: one types, the other saves), `tests/unit/prose-take.test.ts` and `tests/unit/page-forms.test.ts` (the real editor), `tests/integration/share-room.two-people.test.ts`, `tests/e2e/page-for-two.spec.ts`; `tests/unit/sharing.test.ts` "a page with no blocks here reads its story", `tests/e2e/share.spec.ts` "arrived with only its story".
- **#75 — The refs mirror keeps element-bearing block bindings id-swap-safe.** `atlas_page_refs` = the element ids of element-bearing blocks in block order — element-card `elementId`s AND circle `knowerId`s — as a flat array any id rewrite handles (the re-key kernel's `rekeyBody`, which also walks the blocks raw; the old flat `rewriteIdReferences` retired with Route 2's rebuild); `blocksOf()` heals each block's nested id from the mirror positionally. Any future block kind that binds an element id MUST join both `pageRefsFor` and the `blocksOf` healing walk. Never read `atlas_page_blocks` raw for rendering — always via `blocksOf()`, with the world's whole list of elements.
- **#76 — Page prose never derives relations.** Mentions/chips in page prose are presentation; no Involves writes, no holder semantics. The page's element bindings are its element-card blocks (mirrored in refs).
- **#77 — Page writes are serialized per room mount** (a promise chain): two rapid edits on the same element race inside FolderStore's read-merge-write and silently lose the first field otherwise. *(Later the store also serializes per-id at the boundary — convention #79 in DESIGN_LAWS.md — covering every room. The room chain remains: its await discipline additionally guarantees whole-block-array patches are computed from post-write state, which a store-level chain can't provide. Page deletes route through the same room chain so queued writes land before the file disappears.)*
- **#78 — `share-page-render.ts` stays store-free.** It takes resolved data (an elements Map) and returns DOM — the visitor preview and the future viewer tool share it. No imports from state/store/sync, ever.

---

## Sharing Room (atlas) — first sketch

Route: the existing `publish` stub, renamed **"share"** (`#/w/<id>/share`).

**What you SEE:** your Pages + the World Showcase as a list/gallery (title, intent, view count, public URL, live vs snapshot, last-published); optionally a **graph overview** ("what have I exposed publicly?") — pages linked to the elements/circles they include (doubles as an over-share check).

**What you DO:** create/edit a Page (the block builder); insert blocks; publish / republish / revoke; copy link; set a custom slug; configure the World Showcase; preview as visitor.

---

## What Sharing Is NOT

- Not a self-hosted CMS — atlas authors, OW backend stores snapshots, the viewer renders.
- Not a freeform design canvas — opinionated blocks + theme tokens, no raw CSS.
- Not a collaboration/multi-author tool — that's OW sync semantics.
- Not a print pipeline — PDF/EPUB export is a separate future pillar.
