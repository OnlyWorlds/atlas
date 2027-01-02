# Atlas — Writing Design

**Version**: 3.6 (2026-11-23): 1.125.17, element names in prose are found by the SDK's `nameFinder` (#53; DESIGN_LAWS conv. 197). v3.5 (2026-11-14): 1.124.6, an `ow://` link glued to a word before it is prose (#48). v3.4 (2026-11-14): 1.124.2, an `ow://` link in prose is read by the OnlyWorlds address rules through `core/ow-links.ts` (conventions #48, #50; DESIGN_LAWS conv. 189). v3.3 (2026-09-04) — find bar "Link to element" at both tiers, find in the compiled view, unlinked mentions in the element preview, the label law extended to read-only renders (conventions #49b, #49e). v3.2 (2026-05-24): context pane promoted to tool-global
**Status**: v1 + v1.5 + v2 batch all shipped. Then the writing-context pane came to the right tab, was polished (Featured/Planned, click-recenter, reading-mode redesign), and was promoted to a tool-global Context tab — see `DESIGN_SHELL.md` "The context pane" section for the cross-route architecture. Writing-mode behavior in the context pane (Cast + Potentials + chip-click selection + Featured/Planned semantics) is unchanged.
**Related**: `DESIGN_SHELL.md` (Rooms model, **the context pane**), `ATLAS_FIELDS.md` (atlas-specific fields), `DESIGN_HOME.md`, `DESIGN_SHARING.md`

---

## Vision

Atlas as a primary writing tool. Books, chapters, scenes — long-form fiction or campaign prep written *inside* the world it describes.

**The differentiator**: your world is one keystroke away while you write. Characters, locations, objects — connected, navigable, never far. Other tools either prioritize prose with the world bolted on (Scrivener, Ulysses) or prioritize the world database with prose as an afterthought (World Anvil, Campfire). Atlas keeps both in one runtime, with the prose surface as the first-class citizen.

The user can move to another OW tool and keep their content (prose lives in the OW Narrative `story` field as markdown). They lose atlas-only affordances (richtext styling, atlas-specific node types, auto-derived relations) but never their words.

---

## User Stories (the writing workspace serves these, in priority order)

1. **The drafting writer**: opens atlas, jumps to where they left off, cursor lands in prose. Large surface, minimal chrome. Writes for 40 minutes. Word count updates in the footer. Nothing interrupts.
2. **The connecting writer**: mid-sentence wants to mention a Character. Types `@halloway`, picker finds Halloway via name or alias, Enter inserts a cyan chip. Later, the chip can be clicked to open the element in the right pane without leaving the prose.
3. **The world-consistency writer**: writing a scene in a known Location. Hovers a chip to see the linked element's name and type. Clicks through if more detail is needed. Returns to prose with no context lost.
4. **The structuring writer**: wants to see book/chapter/scene shape. The sidebar tree shows it. Drag-reorder shuffles scenes. Breadcrumb in the workspace shows position.
5. **The exploratory writer**: has an idea but doesn't know where it fits. Creates a Draft (tier l4 — flexible parent). Lower stakes. Promotes it to a scene later when it crystallizes.
6. **The reviewing writer**: wants to read their own chapter as a reader would. Toggles reading mode — no chrome, serif type, generous line height.
7. **The portable writer**: moves to another OW tool. Sees their prose as clean markdown in the `story` field. Loses the atlas richtext styling, keeps every word and every link.

The workspace solves stories 1–3 directly; the sidebar handles 4; tier model handles 5; reading mode handles 6; markdown serialization handles 7.

---

## The model — supertype-tier (unchanged from v2.1)

A Narrative belongs to the writing tree iff its `supertype` matches one of the four configured tier labels for the world. The supertype value IS the tier — atlas writes it directly, no canonical/display split.

### Four tiers

| Tier key | Default label | Constraints | Tree role |
|---|---|---|---|
| `l1` | **Book** | No parent | Top of the tree |
| `l2` | **Chapter** | Parent must be l1 | Children of books |
| `l3` | **Scene** | Parent must be l2 | Children of chapters; no children from atlas's create flow |
| `l4` | **Draft** | No parent constraint | Flexible — root, under any tier, or under another draft |

Tier `l4` (Draft) is the flexible joker. See v2.1 history for full constraints discussion.

### Storage shape

Atlas's create flow writes a Narrative with these fields:

| Field | Value |
|---|---|
| `supertype` | `labels.l<n>` for the chosen tier (e.g. "Book") |
| `subtype` | Not set — **always left empty for the user** |
| `parent_narrative` | Required for chapters and scenes; optional for books and drafts |
| `order` | Sequential integer within sibling group |
| `story` | Empty on create — the primary writing surface (text-long), markdown serialization of the richtext document |
| `atlas_richtext_json` | High-fidelity TipTap JSON document (atlas-local extension field; stripped on API push) |
| `atlas_aliases` | Optional `string[]` of name aliases — feeds the link picker (atlas-local extension field) |

---

## Customizable labels, setup, promote, label-rename migration

Unchanged from v2.1. See git history for full text if needed (these flows are shipped + stable). Brief summary:

- User picks l1-l4 labels in Settings → Writing or via the writing-room setup screen.
- `isWritingInitialized` smart-detects when setup is needed; setup screen offers detect/adopt + promote-existing-narratives.
- Renaming a label triggers `applyLabelRenameMigration` to rewrite supertype values on existing narratives.

---

## Element-detail integration (unchanged from v2.1)

When the user edits a Narrative's `supertype` in element-detail, the field-edit popover surfaces the four tier labels as suggestion chips. Free-text override removes the narrative from the writing tree (still visible elsewhere).

---

## Sidebar (unchanged from v2.1)

The writing tree lives in `src/sidebar/writing-sidebar.ts`. Two-band header (create row, search row), tree with tier-aware icons, chevron expand/collapse, drag-reorder (sibling-only). See v2.1 for layout details. Sidebar takeover via `state.ui.sidebarWritingOverride`.

---

## The writing workspace (v1 — NEW in v3.0)

This is the redesign. The middle pane in writing mode stops being a generic element-detail and becomes a dedicated prose-centric writing surface.

### File

`src/middle/writing-workspace.ts` — new module, parallel to `element-detail.ts`. Mounts when `route.mode === 'writing'` AND an active narrative exists in the URL hierarchy. Falls back to the empty state in `writing.ts` when no narrative is selected.

### Layout (single column, prose-centered)

```
┌─ 36px header (reuse element-detail-header.ts unchanged) ───────────────┐
│ [icon] Narrative name  [TIER]  [+ child]  [pin]  [sync]  [delete]     │
├────────────────────────────────────────────────────────────────────────┤
│                                                                        │
│   Narrative name                  ← inline editable (click to edit)    │
│   ─────────────────────                                                │
│   Book › Chapter › Scene name     ← breadcrumb, each segment clickable │
│   📅 Date label                   ← inline start_date (or date range)  │
│                                                                        │
│   ┌─ TipTap editor ──────────────────────────────────────────────┐    │
│   │                                                              │    │
│   │   [generous prose surface, max-width 800px on contents]      │    │
│   │   [autogrowing; pane fills vertically]                       │    │
│   │   [chips render inline as styled cyan spans]                 │    │
│   │                                                              │    │
│   └──────────────────────────────────────────────────────────────┘    │
│                                                                        │
│   ▶ Details (description, subtype, characters, locations, …)           │
│   ▶ References (3 elements link to this narrative)                     │
│                                                                        │
│            [📖 reading mode]  1,247 words · 5 min · saved 12s ago      │
└────────────────────────────────────────────────────────────────────────┘
```

### Why one column, not three-pane

Cross-tool research showed the three-pane shell is the genre default (Scrivener, World Anvil, NovelCrafter) — and also the genre's primary complaint surface. Writers describe feeling overwhelmed by always-visible chrome. Atlas's sidebar already handles structural navigation; an always-visible third panel for "world context" duplicates work that hover preview + the element room can handle on demand.

The collapsibles below the prose (Details + References) keep the full schema editor reachable without it competing for the writer's eyes.

### The 10 v1 essentials

1. **Reuse `element-detail-header.ts`** for the 36px band — tier badge, child-create buttons, pin/sync/delete affordances. Already extracted.
2. **Inline editable title** — large, click-to-edit. Port from element-detail.
3. **Breadcrumb** — Book › Chapter › Scene with clickable segments.
4. **Inline date row** — `start_date` (and `end_date` if present) shown as a single tidy line.
5. **TipTap editor** — mounted in the prose slot. `prose` class, max-width 800px on contents, generous vertical space, autogrowing.
6. **`@` element picker** — see Linking Model below.
7. **Dynamic chip rendering** — chip display text resolves from the store by UUID on every render, so renames propagate without touching markdown.
8. **Collapsible "Details"** — wraps `element-detail-fields.ts` unchanged. Collapsed by default.
9. **Collapsible "References"** — wraps `element-detail-refs.ts` unchanged. Collapsed by default.
10. **Footer** — live word count, reading-time estimate (words / 250), save state derived from sync pill state, "Open as element →" link. (Gone since: the word count is a corner of its own, and what it says of the text being saved is below.)

**That the text was saved** (1.152.0, `noteSaved` in `src/middle/open-text.ts`; the words are `savedWords`, `src/core/saved-words.ts`, the Description box's own): in the corner before the word count, "Saved in this browser", "Saved in its folder" or "Saved", once a save has landed in the folder and nothing was typed since. It goes with the next letter. It belongs to one opening of one narrative (`Opening`): a save that lands after the scene was left says nothing on the next one's page, a scene opened and not written in says nothing, and neither does Atlas's own write of a chip's new label. A save that failed or was refused has no word, and neither has one that found somebody else's text in the file, which writes nothing (below). A letter typed and taken back brings the word again once the file itself says it holds that text. It goes too when the world's list says another text for the open scene than this opening put in the folder last (a sync round brought a colleague's). **A save is skipped as unchanged only** when no other of that scene is under way and the text is what the last one that landed wrote: letters taken back while their save ran stayed in the file before. Aloud at the first save of an opening and as the text is left (`sayQuietly`). None in the compiled view; in focus mode it goes with the word count. The line being written stays clear above the corner (`clearBelow`). Guards: `tests/unit/writing-saved-word.test.ts`, `tests/e2e/writing-workspace.spec.ts`.

**Somebody else's text in the open scene** (1.152.1; `src/middle/open-text.ts` since 1.154.0, which an open knowledge entry shares: the room draws the editor, names the relation fields that go with a text and says "Saved"): no text anybody wrote goes without a press. One record holds what is known of a scene, from the first time the room is on it, whichever view or visit asks (`src/core/scene-record.ts`): the text the editor was drawn from or saved, the last one this session put there and those on their way, my text that is in no file, theirs as it is shown, and mine given up. A text goes over what stands in the folder only when it was made from exactly that text, or says the same (line ends and white space at the very end aside, `src/core/same-text.ts`); any other is another text, by whatever way it came: a pull, another program on disk, a second machine, a link of one's own. That this session wrote it is no leave to write over it. It chooses the words alone: no line after one's own link, and "Another text of yours stands in this scene." where it and mine part. Everything drawn is read from the record (`src/middle/writing-theirs.ts`), and no redraw, remount, view or newer version clears it. A scene is mounted from its element read after the last save of it has landed, never before (`openScene`).
- **The save asks first** (`putStory`): it reads the text in the folder in its own lock and, meeting another than mine was made from, writes nothing. The relation fields made from a text are joined there too, to what the file holds and not the world's list, and so are those a scene is brought up to date with as it opens (`selfHealRelations`). After an error it reads the file once: a write can land and still be answered with one, and then it landed. A choice left unmade gives no leave either: once it is off the screen, mine may go only over the text it was typed on (`putChoiceAway`), so a "Retry now" that still stands writes nothing over theirs. This is the net under the rest. What the sync engine does with a conflict it finds itself is unchanged.
- **With nothing unsaved the new text is shown** (`weigh`, `receive`, `showAnew`): when the world's list says another text, the file is asked, since a list may be older than a save, and the editor is drawn from it, the scroll and the caret where they were, its undo begun anew, with the line "This scene was changed elsewhere. You see the new text." until the next letter. It waits while a word is composed, a menu, a picker or a modal is open, a field is typed in or a finger is down (`handBusy`; one timer asks again). A view-only world is drawn too.
- **With something unsaved the person chooses** (`meet`): a block between the bar and the prose, which covers no line and moves none that the scroll can hold. See theirs unfolds their text; Save mine writes mine against the text that was shown, and a newer one is met in its turn; Keep theirs draws theirs as the file has it, and mine stands folded over the prose with Copy the text, under a line that says it goes when the scene is left, through every newer version until then, each one given up where there are more; nothing is put on the clipboard unasked. The scene stays in the editor until it is left; Compiled says so, as it does while a text can't be saved. On a low screen the blocks leave four lines of the prose, the caret's in sight (`keepLines`). Typing goes on and is not saved, and "Saved" doesn't stand.
- **My text waits**: the record is kept in this browser's localStorage (`atlas_scene_waits_<world>:<scene>`) from the moment the choice stands, at every pause after and at a save that fails, so a tab closed or killed loses the letters since the last pause at most, and what waits is always the newest; the next save that lands drops it. The scene then opens in the editor, not compiled, with my text: saved by itself where the text it was typed over still stands (a save that failed), with the block where another does. As the scene is left it is said once ("Your text of The crossing waits there."), or offered to be copied where the storage has no room or the scene is not in the list, which is no proof that it is gone: nothing is swept. In a world that is view-only now it is shown with Copy the text alone. It goes with the choice, with a world deleted here, and with Forget everything; a world only removed from the list asks first, naming the scene (`src/ui/remove-waiting-modal.ts`). A re-key moves it.
- **The other roads that write a story** write only over the text they read: split asks at the press and keeps its dialog (`whyNotSplit`), linking and unlinking over many narratives leaves one that changed and counts it, the story on a Narrative's own page offers what was typed to be copied (both through `writeStoryOver`, in the element's lock). While a text of mine waits, what they wrote is asked about. An import's add and take measure inside the lock, and so does its overwrite (1.154.0, DESIGN_IMPORT "Conflict UX").

An open knowledge entry has the same road (DESIGN_KNOWLEDGE "Somebody else's text in an open entry"); the page room keeps its own (conv. 111). Guards: `tests/integration/writing-open-scene.test.ts` (over the sync engine), `tests/integration/writing-open-scene-sequences.test.ts` (every sequence of three of what can happen, and people at work from fixed seeds; `SCENE_WALKS=600` and `SCENE_WORK=220` for many more), `tests/unit/scene-record.test.ts`, `tests/unit/remove-waiting.test.ts`, `tests/e2e/live-folder.spec.ts`.

**With nothing picked** (1.172.0; `src/middle/writing-stories.ts`, drawn by `src/middle/writing.ts`): the stories there are, by name: the tree's roots in the tree's order, each with its first words (`excerpt`) and a press as wide as the page to its text, 44 px at the least under a finger; twelve, then "+N more". Under them stand the two presses of the empty room, New book and New draft in the world's own words, and a story made by either opens to write, the caret in its empty text; last the line of tier labels. A view-only world has the list and the labels. Before, the room said to pick one "from the sidebar", and a phone has no sidebar in sight.

**Told already** (1.173.0; in a shared world it lists what others told too, with who, `madeByOther` in `src/core/made-by.ts`; rules `src/core/told.ts`, drawing and press `src/middle/told-go-on.ts`): somebody who had three lines in an Event came to write on, and met a book with no words. So under the stories, or in place of "No books yet", stand the Events with a description that no story names in its `events`, each by name with its first words, the one edited last first; six, then "+N more". **Go on with this**, there and on the Event's own page, makes a story of the first tier: the Event's name, its description as the text, the Event in `events`, its own Characters and Locations; it opens with the caret at its end. The Event is read and never written, and the two texts part from there; what was taken over is kept beside the story (`atlas_told`, ATLAS_FIELDS.md). Left out: an Event known of only by name, kept here outside the key's view, held for review, hidden (its text would stand in a story that is not), and what a game recorded. Nowhere in a view-only world, in the tour and in the demo. A press is held by world and Event from before its first await, and asks the folder whether a story names the Event by now: then that one opens.
- **What an Event gained since** (1.174.0; rules `src/core/told-since.ts`, drawing and presses `src/middle/told-line.ts`): over the open story stands "The Event has more in it now than when this story was made from it." ("The Event" leads to its page; the two are often named alike, so its name is only on the link), the new words (`excerpt`, 300 characters), Add it at the end and Leave it. More is what stands in the Event after exactly the text taken over, from a line of its own on; changed further up, shortened or gone on within its last line alone, it says nothing. Where every paragraph of it stands in the story word for word (read without marks, escapes and addresses), nothing is offered; else all of it is, since with a part left out a line said twice, or an empty line in code, would tear the rest. The same Events as above, and only for who may change the story; not in the compiled view.
  - **Add it at the end** is one edit in the open editor, a step of its own to undo, an empty last line filled. What goes along with it into the file is `Opening.also` (`src/middle/open-text.ts`): the note, and those of the Event's own Characters and Locations that the new lines name (`namedIn`; somebody taken out of the story does not come back with other lines), written with the first text that lands and has it, in the same lock, a later opening's too where the save failed or waited on a choice. The press asks again what is offered, since the line stands still while somebody writes: an Event hidden or changed meanwhile, or the same lines typed by hand, and nothing is added. Undone before that save, nothing is written of it; undone later, the note stays, and it is not offered again. At a desk the caret stands at the end; a finger gets no keyboard, the last line is scrolled into sight.
  - **Leave it** writes the note alone, of the Event's text as it was shown. Like every note of this folder's it marks the story as edited here, so a linked world sends it once more, without the note.
  - It waits while two texts are to be chosen between or one is to be copied, and while somebody writes in the text it neither comes nor goes: it is asked again as the text is left. Never redrawn under a press. Guards: `tests/unit/told-since.test.ts`, `tests/integration/told-line.test.ts`, `tests/e2e/told-since.spec.ts`.
- **A world's only Narrative in the tree opens by itself**, in the address's place (`navigateInPlace`), so Back leads to where one was and not to the list and in again. Asked once as the room is come to by its own address, after the world was read. Not where a story went while the room was open: whoever deletes one of two sees the one that is left, and is not taken into it.
- **The caret of a press** (`src/middle/story-caret.ts`): a story opened from Home by a press on its words or its name in the strand's box opens with the caret after its last letter (`src/middle/writing-caret-end.ts`), that line in sight above the corner. Asked by that press, taken once by that story, dropped as soon as the address goes elsewhere: a reload, Back, the book icon and a link from elsewhere set none. Never in a view-only world, on a story this person may not change or in the compiled view. After a block kept as typed it stands in the empty line under it.
- Nothing of this under the guided tour, whose steps point at the tree, nor while the setup screen stands. Guards: `tests/unit/into-a-story.test.ts`, `tests/e2e/into-sight.spec.ts`.

**The line on stories in stories** (1.121.0; when and how 1.172.0; `emptyBookLine` in `src/middle/writing-helpers.ts`): "Stories can stand inside one another, like chapters in a book.", the same words whatever the world calls its tiers, at the workspace body's top under the sticky bar. Derived, no stored flag: on an opened narrative at tier l1 whose own text is not empty, in a world with a second Narrative in the tree and none that stands in another, never in a view-only world. Whoever writes a first story hears nothing of tiers. It stands over the text, so it neither comes nor goes while the caret is in there: it is painted as the text is left, after the press that left it. Guards: `tests/unit/writing-empty-book.test.ts`, `tests/unit/writing-first.test.ts`.

### Storage model

Two fields on every Narrative:

- **`story`** (canonical OW text-long field) — markdown serialization of the document. Source of truth for OW interop. Other OW tools see this.
- **`atlas_richtext_json`** (atlas-local extension field, added to `ATLAS_LOCAL_EXTENSION_FIELDS` in `core/constants.ts`) — full TipTap JSON document, preserves atlas-only formatting and custom node types. Stripped on API push; persists in folder storage.

**On load**: atlas reads `atlas_richtext_json` if present, unless `story` holds text it does not (DESIGN_LAWS conv. 116: plain text wins); otherwise reads `story` into a TipTap doc (`readStory`). The "no sidecar, only markdown" case is the migration path for narratives already in the world (AtlasMoppetopia, others).

**On save** (debounced via existing sync debounce window):
1. TipTap doc → markdown serializer → write to `story` field.
2. TipTap doc → JSON → write to `atlas_richtext_json` field.
3. Auto-derive relation fields (see below).
4. Single `folder.updateElement` call. Sync push fires via existing `requestPushIfLinked()` pipeline.

**What the editor can't show stays in the story (1.162.1).** Nothing is taken out of a text that the person didn't take out. `src/middle/story-reader.ts` reads each top block by the editor's reader and writes it by its writer; one that lacks a word, a number, an address, a tick or code after that (`src/middle/story-loss.ts`) stands in the document **as typed** and is written back byte for byte. By what is lost, never by a list of kinds: a table, a comment, a link's definition or its title, HTML with no form (`<sub>`), a list of years. A sign the writer writes its own way (`* a` as `- a`, `<br>` as a line's end, `1. 1. 1.` as `1. 2. 3.`) is no loss, and a text that loses nothing is read as before.

- **In the document** (`src/core/kept-as-typed.ts`): the block is a `codeBlock` whose language no fence can name (it starts with a space), a picture an `elementChip` with no id, of type `picture`, its label the picture as typed. A tick is its letters, `[ ]` and `[x]`, at the start of the point's text. **No node of a new name**: an editor that meets one it doesn't know opens the whole text empty, and the next letter saves that. An Atlas before 1.162.1 opens such a scene from its story, as it always did (its own loss of a table comes back with it), keeps pictures and ticks, and shows a page's block as code.
- **On the screen**: the type a code block has, under one line, "Kept as typed"; no menu, no cells. Typed in and deleted like any text. The picture is its alt text and can't be typed in; nothing is fetched.
- **Who reads it** reads the story, where it stands as it always did: the compiled view, the word count (the editor counts it by the same `markdownToPlainText`), search, the published page, the links in it. **No press makes a name in it a link**: the hints, Link all, a word, a selection and the closed scenes' links pass over it, and so does the count of unlinked mentions, which offers what they would write. A story never opened in the editor has no such block yet: Link all reads and writes its Markdown as before.
- **Lists** (1.162.1): a numbered list is read by `marked` itself, as bullets are (`writing-workspace-as-typed.ts`): the kit's own reading of one trimmed the first line under a point alone, so the second of two came under the first. The writer puts each level four further in (form `whole`); before, the third stood ten in and was read as text. What a point holds stands as far in as its words (three under `1.`), a second paragraph after an empty line, and so does a list that begins past one. A list of plain points two deep is written byte for byte as before; the older form is in `PAST_FORMS`. A line that begins with a letter and a dot is a line, no list. What somebody wrote two in under `1.` is moved in for the reading (`underItsNumber`), since many write it so and Atlas did.
- **A document the editor allows** (1.164.0, `inOrder` in `writing-workspace-load.ts`): a picture alone on its line stands in a paragraph, a point begins with a paragraph (an empty one before a list, code, a quote or a heading of its own), an empty quote holds one. Loose in the document, a key pressed near it throws and does nothing. A rich text saved before is put in order as it opens. The writer puts what a wordless point holds beside its sign (`- - a`) and an empty line before a list that begins with a bare dash, which under words makes a heading of them (form `beside`).
- **Marks within marks** are written within each other (`serializeRuns`), white space outside of their signs, a link round each piece by itself. A tag or an entity typed as words is escaped.
- **At the edge of code and of a kept block** Backspace and Delete join only plain words; a paragraph with a link, a picture or a mark stays apart, and the caret steps over (`staysApart`). No link is made over a picture.
- Guards: `tests/unit/story-lists.test.ts`, `tests/unit/story-kept-beside.test.ts`.
- Guards: `tests/unit/story-reader.test.ts` (every kind alone, first, last, between, in a quote, in a list, and at random; `STORY_ROUNDS=9000` for many more), `tests/unit/kept-as-typed-readers.test.ts`, `tests/unit/story-kept-as-typed.test.ts`, `tests/e2e/story-kept-as-typed.spec.ts`.

**Coherence**: the two representations are atomically updated in the same write. **Out-of-band `story` edits (RECONCILED)**: made while atlas is open, the scene is drawn from them or the writer chooses ("Somebody else's text in the open scene" above); made while it was closed, the sidecar rule at open opens `story` (conv. 116). No fingerprint was needed: the comparison is `serialize(sidecar)` against `story`, then against the NORMALISED story, and every Atlas writer keeps the two halves equal (the bulk writers derive `story` from the sidecar). Atlas-only styling is the documented cost when `story` wins. (An earlier pass found the shadowing; this paragraph used to say so.)

### TipTap stack (the library decision)

Library: **TipTap 3.x** (ProseMirror-based, framework-agnostic, MIT-licensed).

Packages:
- `@tiptap/core` + `@tiptap/pm` — editor runtime
- `@tiptap/starter-kit` — paragraph, bold, italic, headings, lists, blockquote, horizontal rule, strike
- `@tiptap/extension-mention` + `@tiptap/suggestion` — `@` trigger state machine
- `@tiptap/markdown` — bidirectional markdown serialization (official, MIT, currently in beta — pin version; round-trip-test every custom node)

Bundle estimate: **~70-80 KB gzipped**. Atlas currently sits at 155 KB gzipped JS. Total post-integration: ~225-235 KB gzipped. Within our ~100 KB headroom budget.

Rejected alternatives (research-backed):
- **Lexical** — memory leak benchmark (3.9 GB crash at 23 min in sustained-session stress test). Wrong shape for atlas writing sessions.
- **Slate** — React-only. Atlas is vanilla DOM.
- **Quill v2** — Delta format awkward for tree-shaped content; markdown is community plugin, not first-class.
- **Editor.js** — block-based, slow on paste at long-doc scale (10s lag on 100+ line paste).
- **CKEditor 5** — ~150-300 KB gzipped even tree-shaken. Over budget.

Fallback if TipTap's markdown beta bites us: drop to raw ProseMirror + `prosemirror-markdown` (same engine, full control, ~15 KB savings). Same TipTap doc model, so no rewrite of the workspace.

### Linking model (the full picture)

**Writer experience — explicit `@` trigger (v1 primary)**:
1. Writer types `@` in prose.
2. Picker popover appears at cursor (TipTap suggestion extension provides trigger + state machine; we build the popover UI to match atlas's glass aesthetic).
3. Writer types `dri` — picker filters by fuzzy match against element **name + atlas_aliases** across all 22 element types in the active world.
4. Picker rows show: `[type icon] Element name · Type · disambiguating subtitle`. Recents-first when query is empty; then fuzzy score.
5. Writer hits Enter (or clicks).
6. The `@dri` text in the prose is replaced with a styled cyan chip showing the element's current name.
7. Markdown serialization: `[Display Name](ow://<type>/<uuid>)`.

**Writer experience — first-mention auto-link (v1 stretch, see Bout H)**:
1. Writer types "Drizzle did not own a calendar" — no trigger.
2. Background tokenizer matches "Drizzle" against the element name+alias index for the active world.
3. Atlas shows a subtle dotted underline (pointer cursor) under the word.
4. **Promote it (`writing-workspace-autolink.ts`): CLICK the dotted word (primary — works even if the editor isn't focused; a finger's press shows a card with Link the name here instead, "Click + hover" below), or HOVER it and press Tab (hover-authoritative: the hovered word links, not "the first"), or Tab with the caret inside it, or right-click → "Link to X".** OR keep typing → suggestion fades, word stays plain text. Tab never escapes the editor while there is a hint to link. Shared plugin, so identical in the knowledge + share editors.
5. Once Drizzle is linked once in this narrative, atlas does NOT suggest linking subsequent mentions. First-mention rule (Loreteller's universal pattern).
6. For ambiguous names (2+ matches), suggestion is suppressed — writer must use `@` to pick explicitly.

**Aliases**:
- Each element gets an atlas-local `atlas_aliases: string[]` field.
- Editable in element-detail — the schema-driven editor surfaces it like any other field.
- Stored as e.g. `["Hal", "Lady Vareth", "the duchess"]`.
- Both the `@` picker AND the auto-link tokenizer match against `name` ∪ `atlas_aliases`.
- Critical feature per research — without aliases, writers stop linking after 2-3 mentions because matching the canonical name breaks flow.

**Same-name handling**:
- Two Characters named "John" both have distinct UUIDs.
- Picker shows both with disambiguating subtitle (element type + parent context where available, falls back to description first 30 chars).
- Writer picks one explicitly — that UUID is what's stored.
- Stored markdown: `[John](ow://character/uuid1)` and `[John](ow://character/uuid2)` — distinct, never ambiguous in data.
- Both chips render as "John" but point to different elements; hover/click resolves to each individual element.
- Auto-link with ambiguous names: suppresses ghost suggestion entirely.

**Renames**:
- Markdown stores `[Drizzle](ow://character/abc-123)`.
- On render: TipTap parses markdown → for each link node, look up element by UUID in atlas store → chip displays element's **current** name.
- Rename "Drizzle" to "Drizzleton" via element-detail → all chips re-render as "Drizzleton" immediately.
- Save serializes back with updated display text.
- **Manual display text override**: if writer types `@hal` and then edits the chip text manually (v1: no UI to do this; v2 will likely add), atlas detects `displayText !== element.name` and preserves the manual text. Punt on the UI for v1.

**Click + hover** (a finger's press since 1.172.0; one seam for the writing room, a knowledge entry and a page's text: `namePresses` in `src/middle/writing-workspace-name-press.ts`, the card in `src/middle/writing-workspace-chip-preview.ts`):
- **Under a finger or a pen** (the press itself, whatever the device) a name, dotted or linked, shows the card, and nothing is linked by the press alone. Before, a press on a phone linked the name without a word and a second one did nothing in sight, since the right pane is shut there. The caret goes where the finger was.
- **Under a mouse** a click links a dotted name and shows a linked one in the Web on the right, without leaving the room. Where the Web is not in sight (`webInSight`: the map list or a map stands there, a narrow window with its drawer shut, focus and reading mode) the card answers the click on a link. A mouse resting on a linked name shows the same card after a moment.
- **The card**: the icon and the name; under them the first words of the description, or, where nobody is described, the sentence they first stand in, in the open text, in the writer's own words (`src/core/first-sentence.ts`: 220 characters at most, the name inside them); not that sentence where it is the one that was pressed. Then the type's word, "Open <name>", and on a dotted name "Link the name here", which does what a click does. Nothing says that something is missing. One only known of says what its page says (`knownOfLine`).
- It stands in what is seen, the keyboard up (`visualViewport`), over or under the line the name is in and never on it; its words are cut where there is little room, its presses never. It goes at a press elsewhere, a letter, a scroll of the text by hand and Escape, which is its own. The scroll the keyboard makes as it comes takes the card along. Its presses are 44 px high under a finger and take neither the caret nor the keyboard.
- A text that can't be written links nothing by either hand: its card has Open alone. While a story is read (reading mode) its dotted names have no line, and a finger on one does nothing. Under the guided tour a press links, by either hand, as its step says.
- Guards: `tests/unit/name-press.test.ts`, `tests/unit/first-sentence.test.ts`, `tests/e2e/into-sight.spec.ts`.

### Auto-derive relation fields on save

- Triggered after debounce, after markdown is computed.
- Read the markdown's element addresses with `findOwLinks` (`core/ow-links.ts`, the SDK's reader; #48).
- Group by element_type → `{character: [uuid1, uuid2], location: [uuid3], event: [uuid4]}`.
- For each relation field on Narrative (`characters`, `locations`, `events`, `objects`, etc.): compute UNION of (prose-derived UUIDs) ∪ (existing field value).
- Manual additions to relation fields stay; prose mentions get auto-populated; nothing is silently dropped.
- Edge case: a character mentioned only in deleted draft prose stays linked. This is fine — manual edit in element-detail can remove if needed.

### Reading mode

- Toggle button in footer (icon: `chrome_reader_mode` or similar).
- Adds a CSS class to the workspace root.
- That class: hides collapsibles, hides footer chrome, applies serif font to prose, increases line height to ~1.7, centers content at 70ch.
- Esc returns to write mode.
- Persisted per-world atlas-local pref (so reading mode in one world doesn't bleed into another).

### What v1 does NOT do (now historical — many of these shipped through 228-231; see Roadmap status below)

The original v1 deferral list (hover preview, focus mode, outline view, backlinks, per-narrative notes, word goal, find/replace, inline element creation, element embeds, footnotes/callouts, bidirectional consistency, prose-first extraction, visual narrative graph, compare view, export) shipped piecemeal OR moved to the "Still on the roadmap" / "Dropped" lists below. The unshipped items are tracked there.

---

## Routes (v3.0 — shortened)

```
#/w/<id>/writing                  → writing room, no selection
#/w/<id>/writing/<narrativeId>    → narrative selected (any tier)
```

Ancestry is NOT encoded in the URL — it's derived at render time from the `parent_narrative` chain via `buildNarrativeIndex` + `ancestorIds`. Atlas always has the world's narratives in memory by the time the writing room mounts, so deriving on render has no real cost. A parent cycle in the data (a book set under its own chapter: Containing narrative takes any narrative) is cut where the tree is built, at its highest member (tier, then order, name, id), which becomes a root and ends `ancestorIds`; the stored links stay as they are (1.123.12).

**Legacy form back-compat**: URLs from before the shortening still parse. The parser picks the deepest segment as `narrativeId` and re-emits the short form on next navigation:

```
LEGACY: #/w/<id>/writing/book/<bId>/chapter/<cId>/scene/<sId>
        → parseHash sets narrativeId = sId
        → next writingHash() call emits #/w/<id>/writing/<sId>
```

The URL is the source of truth for which narrative is active (convention #46). Writing-workspace reads the route's `narrativeId`, never mirrors into `state.ui.selectedElementId`.

`writingHash(worldId, narrativeId?)` in `core/router.ts`.

---

## Roadmap status

### Shipped (context pane: writing-only → tool-global)

Big-picture context-pane work moved into `DESIGN_SHELL.md` "The context pane" — that's the authoritative architecture doc now. The writing-mode contributions to the pane (Cast + Potentials + Featured/Planned + chip-click selection + add-to-story button) stay specified here.

- ✅ **Context tab** — was writing-only and ephemeral at first, now tool-global and permanent. Writing route shows Cast + Potentials; element route shows element preview; other routes show empty state.
- ✅ **Force-directed graph** with click-recenter, recent-centers breadcrumb, mouse-back intercept, right-click menu, free zoom/pan, fit-to-view button, hover-fade, hop-depth 1-4 with per-ring caps, element-type filter chips, lock-layout mode, optional element-type edge coloring.
- ✅ **Featured/Planned distinction** in Cast — Featured = in field AND in prose (chip or name/alias text match), Planned = in field only.
- ✅ **Compiled view for parent narratives** — read-only assembly + clickable section markers + collapsible chevrons + tier-specific icons. It prints the writing tree and nothing beside it (1.123.1): its sections, its word count, whether a narrative has a compiled view at all (`narrativeHasChildren`) and what its find bar's "Link to element" writes (`compiledIds`) all read `buildNarrativeIndex`, so a Narrative with no writing tier (a Telling under a Scene) is neither printed nor written; a writer who names it in a tier gets it in both. Guard: `tests/unit/writing-compiled.test.ts` "the tree, nothing beside it".
- ✅ **Sticky bar below element header** — breadcrumb + date + focus/reading/open action icons. The breadcrumb is what the text is part of, never its own name, which stands right above (1.177.0).
- ✅ **Ambient word-count widget** — bottom-right corner, replaces legacy footer.
- ✅ **Reading mode redesign** — hides right pane, disables link visuals, keeps writer's font.
- ✅ **Spellcheck toggle per world** + autolink hints always-`spellcheck=false`.
- ✅ **Backspace-on-chip unlinks**, **right-click chip → unlink**, **right-click autolink hint → Link to {name}**.
- ✅ **Bulk link/unlink**: the corner's link-all button, which says what it links ("Link Ashwall Coast", "Link 3 names", 1.177.0; one transaction, Ctrl+Z undoes) + selection right-click link/unlink + writing-tree right-click over a subtree. Kernel `src/core/prose-autolink.ts` writes BOTH halves for closed narratives, from ONE authoritative half (conv. 116: the sidecar while it still holds the scene, `story` derived from it; `story` when it outranks, the stale sidecar dropped), because two halves transformed apart parted on a first mention in italics; the open narrative routes through live-editor ops (`writing-live-editor-ops.ts`). Same matching rules as the autolink plugin — the index moved to core and is shared.
- ✅ **Unlinked mentions**: `core/unlinked-mentions.ts` counts an element's name ∪ aliases as plain prose across all narratives, as the hints read names (the element's own finder, `elementSpans`: a word edge in every script, folded case; links passed over; cached per elements-array reference). Surfaces: the context-pane preview line "Mentioned, unlinked (N in M scenes) · Link all" (`context-pane-preview.ts`) and the create modal's toast nudge. Link all = `bulkLinkSpans` over the same spans; count and link share `findSpansMarkdown` with `MENTIONS_MARKDOWN` (DESIGN_LAWS conv. 197).
- ✅ **Find bar "Link to element"**: every match of the typed word becomes a chip to a picked element, in the scene (one transaction) or across a chapter/book from the compiled view (disk write over the subtree, `writing-compiled-search.ts` + `bulkLinkTerm`). Not first-mention by design (convention #49e). The compiled view gained find itself the same session.
- ✅ **Aliases editor modal, focus mode, hover preview, find/replace, word goal, inline element creation, split-into-sibling, character cast strip, per-world font family, first-mention autolink, TipTap code-split** — the v2 batch.

### Still on the roadmap

#### Writing room

1. **In-narrative outline disclosure** — H1/H2/H3 jumps within the current narrative's prose. Recommended placement: collapsible disclosure between breadcrumb and prose.
2. **Outline / corkboard view** of writing tree — index cards, drag to reorder, alternate to the linear sidebar tree.
3. **Per-narrative atlas-local notes scratchpad** — like world notes overlay, but per-narrative.
4. **Element embeds** in richtext — render element card inline within prose (TipTap node extension). Powerful for TTRPG handouts.
5. **Footnotes + callouts** as richtext blocks (TipTap node extensions).
6. **Bidirectional consistency check** — "you wrote 'green eyes' but Lyra's element record says brown". Atlas's strongest long-term differentiator per research; no competitor does this. Needs its own design conversation.
7. **Prose-first extraction** — parse existing manuscript via OW SDK → propose Characters, Locations, Objects. Fits OnlyWorlds parsing skill heritage.
8. **Compare view** — two narratives side-by-side for revision.
9. **Export book/chapter to markdown/PDF/EPUB** — lives in the share room per `DESIGN_SHARING.md`. Writing room provides the "publish this book" affordance.

#### Context pane (next from here, low priority)

1. **Edge coloring by Relation subtype** — once we settle on a default palette per relation kind (rivalry red, friendship green, etc.); currently we color by node type instead.
2. **Density slider** — per-ring caps tunable beyond tier defaults.
3. **Compiled view editable** — range tracking from compiled text back to source narrative for in-place edits.

#### Dropped (don't re-add without fresh design conversation)

- **Hierarchical tier-zoom** — replaced by click-to-recenter which gives drill-down for free.
- **Search/highlight by name in graph** — hover already shows names; navigation handles the find use case.
- **Visual narrative graph at `/writing/graph`** — the context-pane graph subsumes this for the writing tree case.

---

## Deferred design questions (slim — most v2.1 questions are now answered in v3.0)

1. **Aliases at OW schema level** — currently atlas-local via `atlas_aliases`. Whether/when to propose council motion to add to OW core schema. See `ATLAS_FIELDS.md` (the tracking register).
2. **Per-narrative atlas-local notes** — separate field (`atlas_notes`?) or hook into the existing per-world notes overlay scoped by narrative?
3. **Word count rollup** — current narrative only in v1. Chapter / book aggregate is v2.
4. **Reading-mode pagination** — v1 ships scrolling reading mode; pagination is a v2 polish question.

---

## Conventions added in v3.0

- **#47**: `atlas_richtext_json` lives on Narrative elements as an atlas-local extension field. Holds the full TipTap JSON document. Stripped on API push. The canonical `story` field on the same element holds the markdown serialization for OW-tool interop. Both representations are written atomically on every workspace save; load prefers `atlas_richtext_json` unless the story outranks it (conv. 116), and falls back to parsing `story` markdown.

- **#48**: Element references in narrative prose are stored as markdown links with the OW URL scheme: `[Display Name](ow://<element-type>/<uuid>)`. Display text is resolved dynamically from the atlas store at render time (so renames propagate). Manual display-text overrides (where `displayText !== element.name`) are preserved on save. **What is a link is the address profile's rule, read only by `core/ow-links.ts` on the SDK** (1.124.2, DESIGN_LAWS conv. 189): the type word lowercase, the id an id in either case of hex, an optional `@moment` and `?lens=<id>`, and whatever follows is prose. `ow://Character/...` and `ow://character/abc` are plain text. An address glued to a word before it (a letter of any script, a combining mark, an underscore: `elbow://...`, `_ow://..._`) is prose too (1.124.6, Council 1540); `*ow://...*` and a chip read. **An id in capitals**: an address names the element whose id equals its id as written; failing that, the element whose id equals its lowercase reading. Atlas never re-spells an id in prose: a chip keeps the id as the link wrote it and resolves it by the same rule, and the chip writer writes `ow://<lowercase type>/<id as held>`. A link with a moment or a lens stays a link mark in the editor, never a chip. A re-key moves only what the address rules read: text they leave as text (a type word in capitals, a short id) keeps its old id. **Known limits** (1.124.2, not taken): an id spelled with zero-width characters, a soft hyphen, full-width hyphens or percent-encoding passes the share scrub's wide pass, and names nothing in any reader (so does an id set apart from its prefix by a space, a cut-short id, and an id in a URL that is no address, such as the API's); a world holding two elements whose ids differ only in case (`A` and `a`) is read by the rule, but readers given no world (a bare mention count) cannot tell them apart.

- **#49**: Atlas elements have an optional atlas-local `atlas_aliases: string[]` field. Both the `@` picker and the first-mention auto-link tokenizer match against `name` ∪ `atlas_aliases` when resolving an element by string. Aliases are stripped on API push (atlas-local extension field).
- **#49b — THE LABEL LAW (Titus)**: creating a link NEVER changes the prose text. Every promotion of existing text (Tab, link-all, selection linking, right-click) keeps the writer's matched text verbatim as the chip label — name matches, case variants, AND genuinely different aliases. The chip's `id` resolves to the canonical element; only the visible text is sacred. One rule site: `promotionLabel` in `core/prose-autolink.ts` (the live Tab handler delegates to it). The editors' chip-label rename sync tolerates any casing of name ∪ aliases (`isValidChipLabel`, same module) — it only rewrites labels stale from an element rename. Inserting NEW content (the `@` mention picker, add-to-cast at cursor) stamps the canonical name, which is consistent: no existing text is changed. **The law reaches the READ-ONLY rendering too (Titus)**: `renderProseFragment` prints the link's label, never the target's name; the compiled view, the share preview and the show viewer all show the writer's words. And the chip-label sync compares TRIMMED labels, so stray whitespace can never read as "stale". Guarded by THE GUARANTEE sweep + a link-then-unlink identity property in `prose-autolink.test.ts`, and a byte-identical prose assertion across link-all in the tour walk e2e.

- **#49c — THE CONFIRM FLOOR**: a delete that CASCADES always confirms, regardless of the user's `confirm_before_delete` preference. The preference reads "Ask for confirmation before deleting **an element**" (`settings-elements.ts`), singular — so it was never an opt-out from destroying a subtree, and atlas has no undo anywhere. Verified live before the fix: deleting a Book from the writing room with the preference off destroyed 8 of 9 elements on one click with no dialog. One rule site, `decideDeleteConfirm` in `core/delete-confirm.ts`, used by the workspace header trash AND the writing-tree right-click Delete. Narratives get a tier-aware sentence in the world's own vocabulary ("2 chapters and 4 scenes"); other types keep the generic dependent count. This aligns the header with what `map-index-tab.ts:555`, `share-room.ts:166` and `writing-sidebar.ts:603` already did — it was the one cascading path still gated by a preference.

- **#49e — DELIBERATE LINKING GOES DENSE, AUTOMATIC LINKING STAYS SPARSE**: link-all and the autolink hints link the FIRST mention per narrative (Loreteller's rule, #53). The find bar's "Link to element" links EVERY match, because the writer typed the word and picked the target: the two gestures answer different questions and must not share a rule. Matching is the find bar's own (`buildTermScanner`: literal, optional case, optional whole word), so what is highlighted is exactly what links; text inside an existing link or chip is never entered; labels stay verbatim (#49b); the word is recorded as an alias when foreign so #53 recognises it in later scenes. In the compiled view the write goes to every descendant on disk with no undo, and the toast says so.
- **#49d — THE COUNT MUST NAME WHAT THE CASCADE TAKES**: the confirm's counts come from `core/narrative-delete.ts`, which walks `parent_narrative` across ALL narratives — mirroring `FsFolderStore.findDependents`, **not** the writing tree. The tree (`buildNarrativeIndex`) filters to narratives whose supertype matches a tier label, so a narrative the user free-texted out of the tree is INVISIBLE there and STILL DELETED by the cascade. Those are counted and named as "N other narratives" so nothing is destroyed that the sentence never mentioned. `narrative-delete.test.ts` asserts the kernel's walk and the store's cascade return the same set — an invariant that opens both files rather than comparing the kernel to a copy of itself.

- **#50**: On every workspace save, the auto-derive pass reads the markdown's `ow://` links (`findOwLinks`, #48; each names its element by the rule for an id in capitals: the id as written, failing that its lowercase reading, so an element held in capitals derives when the link writes it so), groups UUIDs by element type, and writes the UNION of (prose-derived) ∪ (existing relation field value) into each Narrative relation field. Manual relation field entries are preserved. Single `folder.updateElement` call per save.

- **#51**: The writing workspace replaces element-detail entirely as the middle-pane renderer when `route.mode === 'writing'` AND a narrative is active in the URL hierarchy. Empty-state (no active narrative) stays in `writing.ts`.

- **#52** (v1.5 polish): Any override of `.material-symbols-outlined` (font-size, color, etc.) MUST be scoped under a parent class for two-class specificity (0,2,0). The package's `.material-symbols-outlined { font-size: 24px }` rule is single-class (0,1,0) and load-order decides the tie — non-deterministic. Pattern: `.atlas-foo-parent .my-icon { font-size: Npx }` (e.g. `.atlas-link-chip .atlas-link-chip-remove`). Bitten twice (the room-nav chip, then link-chip-remove); locking in as a hard rule.

- **Names no element has** (1.145.0): between the rows "in the text" and the suggestions, Potentials lists the names the open story keeps using (three times at the least) that no element has by name or alias (`namesUsedIn` in `core/text-names.ts`; `namesWithoutPage` in `context-pane-lists.ts`), eight at most, each with Create (the create dialog with the name in it, staying in the room; a new Character or Location is then a row with Link) and × (kept as `name:<name>` in `atlas_dismissed_suggestions`; a message holds Undo, since nothing else brings a name back). The name is never cut, how often is small under it, and Create is a word without a box: a guess beside Link's fact. It shows and never claims: no kind is guessed, no question asked, no text changed. What makes a run of capitals a name is said at the head of the module and was measured: thirty novels it had not seen, 4,000 words of each, 169 names, about nine wrong; with a plain count of capitals half are. A story, an Event, a Relation or a Map called after somebody ("Margot comes home") does not take the name. The lists of small words are English, so in other languages it finds fewer; German is known by its own small words and answers nothing, but for a very short text now and then. Nothing is said in a view-only world, where no element can be made.

- **#53** (v2 batch; the finder since 1.125.17, DESIGN_LAWS conv. 197): First-mention auto-link decorations (the dotted hints), the editor corner's link-all button, the tree menu's "Link mentions in this …", and the Potentials rows marked "in the text" with their Link all find element names with ONE reader, the SDK's `nameFinder` (case `'folded'`), held by the index `buildAutolinkIndex` builds in `core/prose-autolink.ts` (`find(text)` and `ids`). The finder's rules: a whole name only, the character on each side not a letter, combining mark, decimal digit or underscore in any script (so "Éowyn", "Zoë" and "C++ (old)" are found, and "Ana" is not found inside "Anaïs"); case compared by simple case folding; a name trimmed of white space and three code points at least; the longest name where several start together; a name or alias two elements share never answered, nor anything inside it; nothing read inside a markdown link or an address, also when one is typed as plain text in the editor. The live editor's hints read every text node that is not inside a chip, so text carrying a link mark or a code mark is hinted (a standing gap), while a closed scene's rich text skips a link-marked node. Atlas keeps around it: the elements scanned (not a narrative, pin, marker or map, and a non-empty string id), each found by `name` and every string in `atlas_aliases`, one longer than 200 code points (counted after the SDK's trim) passed over (the finder's work is at most the text's length times the longest name's); candidate ids already chipped in the doc skipped (first-mention rule); `only`; the writer's span as the label (#49b); and the `@` mention picker takes priority (decorations don't gate Tab handling while the picker is visible). There is no cap on the number of names. The index is rebuilt only when `state.data.elements` reference swaps, no per-tick re-build. The context pane's "Mentioned, unlinked" count and its Link all still use the find bar's term scanner (`unlinked-mentions.ts`), not the finder. See `writing-workspace-autolink.ts`, tests/unit/writing-workspace-autolink.test.ts, tests/unit/names-by-finder.test.ts and tests/unit/name-finder-perf.test.ts.

## Autolink design (v2 batch, Bout 9)

The autolink plugin is a ProseMirror plugin that watches the prose for prose-level mentions of elements that the writer hasn't explicitly chipped yet. It is the COMPANION to the `@` picker, not its replacement — `@` remains the explicit, deliberate path for inserting a chip, with no ambiguity about intent.

### What the writer sees

Writer types: `"the goblin Drizzle waved cheerfully"`.

If "Drizzle" matches an element (any case, a whole name, ≥3 chars, unambiguous, not yet chipped in this doc, `@` picker not open), the word gets a **subtle dotted cyan underline**. Hovering the underline reveals "Tab to link as character" (or whatever type). Pressing Tab with the cursor adjacent → text becomes a real ElementChip and the underline disappears.

Subsequent mentions of "Drizzle" in the same narrative get NO underline (first-mention rule).

### Why these rules

- **Any case, the writer's text kept**: "the consul" links to "Consul" (case compared by simple case folding), and the label is what the writer typed (#49b). A whole name only, so "drizzling" is not "Drizzle".
- **Min 3 code points**: kills "Al", "Bo", "Jo" — short names are too noisy without context.
- **Ambiguity suppression**: if two characters share a name, the writer needs to pick explicitly with `@`. No silent default.
- **First-mention only**: per-narrative rule, matches Loreteller's universal pattern from research. Re-decoration on every mention would be visual noise.
- **`@` picker priority**: when the picker is open, Tab is owned by the suggestion list. The autolink's Tab handler checks `document.querySelector('.atlas-mention-popover')` and bails.

### Where it came from (1.180.0)

An element can carry `x_grew_from`, the standard's grew-from profile: what it was made out of, each seed an element of this world by its address, or something else in words. Its page says it in one quiet line under the text (`src/middle/element-detail-grew.ts`): "The one question she asks grew from Rose." The part is a piece of this element, so it stands first, as what grew; after the source it read as the source's. Whose the seed is stands in brackets, which holds for a drawing's maker and for a sentence's speaker. Two lines at most until somebody presses "more", and a long part is cut so that the source is not. What grew from an element stands at the foot of its page, over what links here, since it speaks of other pages and can become long.

Which seeds count is the SDK's `grewFrom`. Atlas asks it for hidden and proposed ones too, as it shows their pages to whoever holds the world. Where it gives none the page says nothing, neither that there was something nor an offer to add it, and its page never shows the raw key: an entry left out may name something this person may not see. The key is a profile's (`PROFILE_FIELD_NAMES`), so no published page carries it. When elements get new ids, an `at` in the form a writer uses inside a world (`ow://character/<id>`) follows, and so does one on the World; one that names a world stays, this world's too, since an id being replaced may live on in the other (`rekeyGrewFrom`). A seed in another world opens at its page on onlyworlds.com. Guards: `tests/unit/grew-from.test.ts`.

### Already mentioned (1.173.0)

Somebody is written about before they have a page: "Will not carry Bram Tolley." A new element's page, while it has little in it, begins with who has written of it already, each with the sentence and a press to their page (`src/middle/element-detail-written.ts`). Nothing is written into anybody's text, and no link is offered in it.

The rule is `writtenOf` (`src/core/written-of.ts`, pure), over the hints' own finder: the texts of what a person made, the last touched first, at most 200,000 characters; not where the name is inside a link, where the two are linked either way or by a Relation, where two bear the name (the area drawn for a Location is no second one), or where a longer name holds it. **A name of one word counts only as it is written, its capital and all, and not where it merely begins a sentence** (a title or an initial before it ends none: "Dr. Moreau"), so a Rose does not get every rose; the same name further on in the text still counts. A script without capitals has no such sign, and the whole word counts. In German every noun has its capital, so there a Rose can still be a rose: known, not mended.

It is read once as the page opens and stands until the page is left. The line that asks who a Character is to another asks about whoever wrote of them first. Guards: `tests/unit/written-of.test.ts`, `tests/e2e/already-mentioned.spec.ts`.

### Performance

The index holds the SDK's `nameFinder` over the world's names (#53): a trie walked from each place a word can start, longest name first, no pattern that backtracks.

Doc walk on every transaction: one `find` per text node. Already-chipped ids collected in a single descendants walk per re-decoration; the index's `ids` are made once with it. On a 20,000-word document and a world of 5,000 elements with two aliases each a keystroke costs about what the old pattern cost capped at 2,000 names (1.125.17's measurement).

The finder's work is the text's length times the longest name's, so a name over 200 code points is not looked for. With names of exactly 200 code points a text that repeats a name's start costs tens to a few hundred milliseconds a keystroke (tests/unit/name-finder-perf.test.ts holds the ceiling); a finder linear whatever the names (Aho-Corasick) would remove the cut.

---

## What writing is NOT (unchanged from v2.1)

- Not a replacement for prose tools at scale (Scrivener, Word) — atlas is *world-aware* writing, optimized for connection
- Not a markdown power-user surface — atlas is a structured editor first, markdown is a serialization choice for portability
- Not a publishing platform — that's the share room (`DESIGN_SHARING.md`)
- Not a wiki — element descriptions are the wiki; writing is narrative authorship

---

## Research foundations (informing v3.0)

v3.0 incorporates findings from a 6-agent research swarm:

- **Differentiator scout** across Scrivener, Ulysses, World Anvil, NovelCrafter, Campfire, Plottr, Obsidian, Notion — confirmed three-pane shell is genre default AND genre's primary complaint surface; identified "bolted-on editor" as the trap World Anvil falls into.
- **Reddit fiction-writer friction** — confirmed sync-state-invisibility, compile-as-black-box, setup-tax, and chrome-competes-with-page as universal pain points to avoid.
- **Reddit worldbuilder needs** — confirmed unidirectional linking (prose→wiki only) is the universal failure mode; identified prose-first extraction and bidirectional consistency check as Atlas's unique opportunities.
- **Reddit connected-notes power users** — surfaced first-mention rule, alias necessity, and "block references / transclusion aren't for fiction" anti-patterns.
- **Linking UX deep-dive** — established ID-stable links with dynamic display text, type-icon + breadcrumb in picker, and "explicit insertion only in v1" (no NovelCrafter-style auto-detect without trigger).
- **Richtext library evaluation** — TipTap 3.x recommended; Lexical eliminated by long-session memory leak benchmark.

Full agent outputs not stored in repo (would bloat docs); the synthesized findings live in this document as design decisions.
