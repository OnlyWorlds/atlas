/**
 * Middle pane — element detail view (schema-driven editor).
 *
 * Reads schema sections from `field-schema.ts` (SDK FIELD_SCHEMA + ELEMENT_SECTIONS).
 * Each field renders by widget:
 *   - text-short / text-long / number → click value → popover edit
 *   - single-link → chip + pick button (opens picker modal)
 *   - multi-link → chips + add button
 *
 * Reads element data from `state.data.elements` (cached from FolderStore).
 * Writes go through `FolderStore.updateElement` then refresh the cache with
 * a new array reference (force-rerender; convention #2).
 *
 * "Referenced By" section at the bottom: scans `data.elements` for any
 * element whose fields point back at this element's id — SDK-shape-agnostic
 * (scan all array fields whose items have `id` + all scalar id-like fields).
 */

import { getState, openingLine, subscribe, patchSlice } from '../core/state';
import { worldIsViewOnly } from '../core/view-only';
import { isKnownOf, knownOfLine } from '../sync/known-of';
import { homeHash, onHashChange, parseHash, worldHash } from '../core/router';
import type { Element } from '../core/types';
import { getEditorSettings, setEditorSettings, saveRegistry } from '../registry/registry';
import { toastManager } from '../ui/toast-manager';
import { sectionsFor, withMessageLead, type SectionLayout } from '../editor/field-schema';
import { isMessage } from '../core/message-parties';
import { isTourFlagActive } from '../tour/tour-flag';
import { buildZoneSections } from './element-detail-zone-sections';
import { buildCustomFieldsSection, holdsCustomFields, pendingCustomFieldEdit } from './element-detail-custom-fields';
import { buildMapLocalImageRow } from './element-detail-map-image';
import { buildMapStyleRow } from './element-detail-map-style';
import { buildPictureUploadRow, buildPictureLaterRow, pictureLaterWorld, pictureWorld } from './element-detail-picture';
import { buildFilesSection, filesWorld } from './element-detail-files';
import { renderLocatedHere, renderReferencedBy } from './element-detail-refs';
import { buildMessageParties } from './element-detail-message';
import { buildWorkPacket } from './element-detail-packet';
import { buildRecordsSection } from './element-detail-records';
import { drawElementLink, openDrawnElementLink, persistFieldPatch, renderSection } from './element-detail-fields';
import { holdsSentence, sentenceWaits, takeSentence, withSentence } from '../core/sentence-to';
import { openFieldEditPopover } from '../ui/field-edit-popover';
import { markdownToHtml } from '@onlyworlds/sdk';
import { filledSections, isFieldFilled } from './filled-fields';
import {
  buildBelong, readWritten, buildDescriptionBox, buildLostText, buildShowAll, buildWaiting, giveShortFocus, LIVE, openVisit, shortFocus, standInForShowAll, type PageVisit,
  waitingAsks, waitingLanded, waitingText,
} from './element-detail-short';
import { buildWritten } from './element-detail-written';
import { buildGrewLine } from './element-detail-grew';
import { buildTieWhole, leaveTie } from './element-detail-tie';
import { leaveWant, wantSays } from './element-detail-want';
import { buildWho, leaveWho, openWho, whoAsked, type WhoVisit } from './element-detail-who';
import { emptyAway, mayOpenShort, rememberWhole, splitSections, stillAsked } from '../core/short-page';
import { humanizeFieldName } from '../core/field-name';
import { WANT_FIELD, wantQuestion } from '../core/want-line';
import { renderHeader, isEditingIn, pendingInlineNameEdit, imagesFocusBack, shortenTitle } from './element-detail-header';
import { focusWaymark, waymarkHasFocus, waymarkOpenIn, waymarkSlot, type WaymarkSlot } from './waymark-slot';
import { keptSetOf, proposedSetOf } from '../sync/sync-attach';
import { renderElementImage } from '../ui/element-image';
import { renderGate } from '../ui/render-gate';
import { afterPress, pressHeld } from '../ui/press';
import { sameButStamps } from './held-element';
import { escapeText, relativeTime, pressOncePerKey } from '../core/dom-utils';
import { proposedNoteFor } from './element-agent-mark';
import { hiddenMarkLine } from '../core/hidden-mark';
import { doorTrail, type DoorRead, type TrailStep } from '../core/door-trail';
import { doorsNow, onDoorsChanged, refreshDoors } from '../sync/element-doors';
import { buildCharterMarkOffer } from './element-detail-charter-mark';
import { buildPageStrandOffer } from './strand-offer';
import { buildToldOffer } from './told-go-on';
import { nameOrUnnamed } from '../core/type-words';

/**
 * Per-element scroll position memory. Survives re-renders (field edits, link
 * toggles, picker resolves all cause re-renders that would otherwise reset
 * scroll to 0) and back-navigation (A → B → back to A returns to A's saved
 * scrollTop).
 *
 * Key = element id. Cleared lazily on world switch via `resetElementDetailScrollMemory()`.
 * See atlas-deprecated/src/middle/element-detail.ts and craft #104 for rationale.
 */
const scrollMemory = new Map<string, number>();

/** Drop scroll memory — call on world switch so stale ids don't accumulate. */
export function resetElementDetailScrollMemory(): void {
  scrollMemory.clear();
}

/** Re-export from header so callers (zone-create) can still import from here. */
export { requestInlineNameEditOnNextRender } from './element-detail-header';

export function mountElementDetail(target: HTMLElement): () => void {
  target.innerHTML = '';

  function getSelectedElement(): Element | null {
    const state = getState();
    const route = parseHash(window.location.hash);
    // Writing room derives its active element from the URL hierarchy
    // (book/chapter/scene), NOT from state.ui.selectedElementId — that lets
    // the global selection persist across writing-room visits (the room-nav
    // chip keeps pointing at whatever was selected before you opened
    // writing). Without this branch, writing.ts would have to mirror the
    // active narrative into selectedElementId on every navigation, which
    // clobbers the user's prior selection.
    const writingId = route.mode === 'writing'
      ? (route.narrativeId ?? null)
      : null;
    const id = writingId ?? route.elementId ?? state.ui.selectedElementId;
    if (!id) return null;
    return state.data.elements.find(e => e.id === id) ?? null;
  }

  /**
   * Capture the current body's scrollTop BEFORE we wipe target.innerHTML.
   * Without this, every re-render (field edit, link toggle) would lose the
   * scroll position before the live listener has a chance to save it.
   */
  function captureScrollBeforeRender(): void {
    const prevBody = target.querySelector<HTMLElement>('.atlas-middle-body');
    if (!prevBody) return;
    const prevId = prevBody.dataset.elementId;
    if (prevId && prevBody.scrollTop > 0) {
      scrollMemory.set(prevId, prevBody.scrollTop);
    }
  }

  /** The fields that held something since this element's page was opened (Hide empty fields leaves them where they are). */
  let held: { id: string; fields: Set<string> } = { id: '', fields: new Set() };
  /** This opening of the element's page: whether it had little in it, and what a short page remembers. */
  let visit: PageVisit | null = null;
  /** The same opening's "Who is here?", on a Location's page that asks it. */
  let who: WhoVisit | null = null;

  // A background tick (a sync publish, a list refresh) during an inline rename or field edit
  // is deferred, not dropped: it runs once focus leaves the input, after the
  // blur has read the value it commits.
  let renderDeferred = false;
  const onFocusOut = (e?: FocusEvent): void => {
    if (!renderDeferred) return;
    // Focus leaving the mark's fan-out is the press that closes it: the slot runs the redraw once that press lands.
    if (e?.target instanceof HTMLElement && e.target.closest('.ow-waymark')) return;
    renderDeferred = false;
    queueMicrotask(render);
  };
  target.addEventListener('focusout', onFocusOut);
  // A rename that ends with Escape or an unchanged name puts the title back inside its own blur
  // handler, so the input is off the page before its focusout and the page never hears it: the
  // deferred redraw was lost until the next change. Heard here before that handler runs, the
  // input's own focusout carries it (once; the page's copy is a no-op after the first).
  const onBlurCapture = (e: FocusEvent): void => {
    if (renderDeferred && e.target instanceof HTMLElement) e.target.addEventListener('focusout', onFocusOut, { once: true });
  };
  target.addEventListener('blur', onBlurCapture, true);
  // The OnlyWorlds mark beside the name: held open, a redraw waits for its fan-out to close (Waymark R7).
  let mark: WaymarkSlot | null = null;
  let markHadFocus = false;
  let drawnHash = '';
  const dropMark = (): void => { mark?.dispose(); mark = null; };

  // Rebuilt only when an input moved (conv. 146): a rebuild between a
  // press and its release loses the click, and the page subscribes to every
  // store patch (each sync step patches `sync`, which nothing here reads).
  // The parts are every slice the page and its builders read, the route, the
  // tour's two switches and the two pending edit requests.
  const gate = renderGate();

  // A real change elsewhere in the world (another element saved, a round's stamps, the folder
  // written outside Atlas) rebuilds the page, and a rebuild under a press loses the click. The
  // redraw waits for the press, but only while the element drawn is the element now, stamps
  // aside, on the same address, world and registry: every handler on the held picture captured
  // the drawn element, so it may act only while that copy is still true. A change to the element
  // itself rebuilds at once, as before (a lost press, never a stale write), but for what a short page's own
  // Description or tick has just written: leaving the box saves, and the press that left it must land.
  let drawn: { el: Element; worldId: string; active: unknown; registry: unknown } | null = null;
  let alive = true;
  // A press on a short page's own parts reads the world when it lands, not the element drawn: it holds the
  // redraw whatever changed, so a text saved by leaving its box never takes the tick pressed next.
  let pressLive = false;
  const notePress = (e: Event): void => { pressLive = e.target instanceof HTMLElement && e.target.closest(`[${LIVE}]`) !== null; };
  target.addEventListener('pointerdown', notePress, true);
  target.addEventListener('keydown', notePress, true);
  const heldRender = (): void => { if (alive) render(); };
  function holdForPress(s: ReturnType<typeof getState>): boolean {
    if (!drawn || !pressHeld() || window.location.hash !== drawnHash) return false;
    const el = getSelectedElement();
    if (!el || el.id !== drawn.el.id || s.active?.worldId !== drawn.worldId) return false;
    if (!pressLive && (s.active !== drawn.active || s.registry !== drawn.registry
      || !sameButStamps(drawn.el, el, visit?.id === el.id ? visit.wrote : undefined))) return false;
    gate.reset();
    afterPress(heldRender);
    return true;
  }

  function render(): void {
    // A field being typed in and an open fan-out hold a redraw, but never a route change: the
    // page follows the address. Holding it (Back with a field focused) drew the old element
    // under the new address until focus left, its Delete button included.
    if (window.location.hash === drawnHash && (isEditingIn(target) || waymarkOpenIn(target))) {
      renderDeferred = true;
      // Its row is drawn by itself, so whoever is made or comes by a sync stands there while the next name is typed.
      who?.pulled();
      return;
    }
    // Leaving with a field focused: blur it first, so its own commit (blur, change) runs while it
    // is on the page. Firefox fires neither for a focused input the rebuild removes, and the text
    // typed into it was dropped.
    if (window.location.hash !== drawnHash && isEditingIn(target)) (document.activeElement as HTMLElement | null)?.blur();
    const s = getState();
    const touring = isTourFlagActive();
    if (!gate.changed([window.location.hash, s.active, s.data, s.ui, s.registry, s.styles, touring,
      touring && document.body.classList.contains('atlas-tour-basefull'),
      pendingInlineNameEdit(), pendingCustomFieldEdit(), s.active ? keptSetOf(s.active.worldId) : undefined,
      s.active ? proposedSetOf(s.active.worldId) : undefined])) return;
    if (holdForPress(s)) return;
    const sameAddress = window.location.hash === drawnHash;
    drawnHash = window.location.hash;
    drawn = null;
    captureScrollBeforeRender();
    markHadFocus = waymarkHasFocus(mark);
    const shortHad = shortFocus(target);
    const stood = sameAddress ? tickTop(shortHad) : null;
    dropMark();
    target.innerHTML = '';
    const state = getState();
    const route = parseHash(window.location.hash);
    const el = getSelectedElement();

    if (!state.active) {
      target.innerHTML = `<div class="atlas-pane-empty">No world open. Pick one from the sidebar.</div>`;
      return;
    }
    if (!el && state.data.loading && state.data.elements.length === 0) {
      // Still opening: nothing can be said yet of what this world holds (a large one takes many seconds).
      target.innerHTML = `<div class="atlas-pane-empty">${openingLine(state.data.loadingProgress)}</div>`;
      return;
    }
    if (!el) {
      // THE INSTRUCTION HAS TO BE TRUE. "Pick one from the elements
      // sidebar" was false on an EMPTY world: that list deliberately renders
      // nothing (the pulsing + and the home tiles carry the
      // teaching), so this pane sent people to a blank pane. Two correct
      // decisions, one lie where they met.
      const isEmptyWorld = getState().data.elements.length === 0;
      const worldId = state.active.worldId;
      const msg = route.elementId
        ? 'This element is not in this world.'
        : isEmptyWorld
          ? 'This world has no elements yet. Create the first one with the <b>+</b> above the element list.'
          : 'No element selected. Pick one from the <b>elements</b> sidebar.';
      // A not-found id used to be a text cul-de-sac with no way out. The share
      // room already solves this with a drill-in back affordance; this is the
      // same move.
      const back = route.elementId
        ? `<div class="atlas-pane-empty-action"><a href="${escapeText(worldHash(worldId))}">Back to ${escapeText(state.active.meta.name || 'this world')}</a></div>`
        : '';
      target.innerHTML = `<div class="atlas-pane-empty">${msg}${back}</div>`;
      const lost = route.elementId ? buildLostText(worldId, route.elementId) : null;
      if (lost) target.appendChild(lost);
      return;
    }
    renderDetail(el);
    drawn = { el, worldId: state.active.worldId, active: state.active, registry: state.registry };
    if (visit && (visit.focus || shortHad)) {
      if (document.activeElement === document.body) giveShortFocus(target, visit.focus ?? shortHad, visit);
      visit.focus = null;
    }
    // A tick for somebody here adds them to the row over it: the page moves along, and the tick stays under the hand.
    if (stood) queueMicrotask(() => {
      const now = tickTop(stood.key);
      const body = target.querySelector<HTMLElement>('.atlas-middle-body');
      if (now && body && now.top !== stood.top) body.scrollTop += now.top - stood.top;
    });
  }

  /** Where the tick last pressed in this opening stands, or the one with the focus (`had`). */
  function tickTop(had: string | null): { key: string; top: number } | null {
    const key = who && visit ? had ?? visit.lastTick : null;
    const at = key === null ? undefined : [...target.querySelectorAll<HTMLElement>('[data-tie][data-strand-key]')].find(x => x.dataset.strandKey === key);
    return at ? { key: key!, top: at.getBoundingClientRect().top } : null;
  }

  /** Draw again though nothing the gate reads has moved: what a short page's own press changed is in `visit`. */
  function redrawVisit(): void {
    gate.reset();
    render();
  }

  function renderDetail(el: Element): void {
    const header = renderHeader(el, { hiddenNote: true });
    // The way back, by the world's own name: the house among the signs above was not seen for one. The tour has its own way.
    const home = getState().active;
    if (home && !isTourFlagActive()) header.prepend(buildWayHome(home.worldId, home.meta.name));
    target.appendChild(header);
    // The mark sits after the name, never inside it (the name is click-to-rename); mounted here, not in
    // renderHeader, which the writing workspace shares.
    const name = header.querySelector('[data-role="element-name"]');
    const worldId = getState().active?.worldId;
    if (name && worldId) {
      mark = waymarkSlot(worldId, el, onFocusOut);
      name.after(mark.el);
      // A redraw held while the fan-out was open runs as it closes: focus stays on the mark it came back to.
      if (markHadFocus) focusWaymark(mark);
      markHadFocus = false;
    }

    const body = document.createElement('div');
    body.className = 'atlas-middle-body';
    body.dataset.elementId = el.id;
    target.appendChild(body);

    // Live-track scroll position so even partial scrolls survive re-renders.
    body.addEventListener(
      'scroll',
      () => { scrollMemory.set(el.id, body.scrollTop); },
      { passive: true }
    );

    const detail = document.createElement('div');
    detail.className = 'atlas-detail';

    // Proposed, not yet reviewed (conv. 168): said in a sentence under the name, not only
    // in the header word's label (a designer's read of 1.84.0, 2026-10-23).
    const proposed = proposedNoteFor(el);
    if (proposed) {
      const note = document.createElement('p');
      note.className = 'atlas-proposed-note';
      note.dataset.role = 'proposed-note';
      note.textContent = proposed;
      detail.appendChild(note);
    }
    // Hidden (conv. 170): said in a sentence under the name too, so a hidden-only page has
    // more than a glyph (a designer's read of 1.86.0, 2026-10-23); the header leaves the glyph out.
    const st = getState();
    const hiddenLine = hiddenMarkLine(el, st.registry.worlds.find(w => w.id === st.active?.worldId)?.state);
    if (hiddenLine) {
      const note = document.createElement('p');
      note.className = 'atlas-hidden-note';
      note.dataset.role = 'hidden-note';
      note.textContent = hiddenLine;
      detail.appendChild(note);
    }
    // An unmarked Charter: the keeper's one write that makes it the world's (the charter profile, 1.100).
    const activeId = st.active?.worldId;
    let offers: HTMLElement[] = [];
    if (activeId) {
      const offer = buildCharterMarkOffer(el, st.registry.worlds.find(w => w.id === activeId), st.active?.meta, activeId, st.data.elements);
      if (offer) detail.appendChild(offer);
      // An Event nobody has gone on from: Go on with this. Then, for it and for a story, the keeper's Put this first, or the line that it is (S7). A short page moves both down.
      offers = [buildToldOffer(el, activeId), buildPageStrandOffer(el, activeId)].filter((x): x is HTMLElement => x !== null);
      detail.append(...offers);
    }
    body.appendChild(detail);

    // Who is here comes first, before the picture and anything that can be written about the Location.
    const asked = worldId !== undefined && whoAsked(worldId, el);
    if (who && (!asked || who.id !== el.id || who.worldId !== worldId)) { leaveWho(who); who = null; }
    if (asked) {
      who ??= openWho(worldId, el.id);
      detail.appendChild(buildWho(who));
    }
    const inRow = who?.inSight();

    // The element's image, above the field sections — gated on the
    // show_element_images setting. The banner's × flips the setting OFF in
    // place; the header's type icon becomes a clickable thumbnail that flips
    // it back ON.
    if (getEditorSettings(getState().registry).show_element_images) {
      const image = renderElementImage(el, 'banner');
      if (image) {
        const wrap = document.createElement('div');
        wrap.className = 'atlas-element-image-wrap';
        wrap.appendChild(image);
        image.addEventListener('error', () => wrap.remove(), { once: true });
        const hide = document.createElement('button');
        hide.type = 'button';
        hide.className = 'atlas-element-image-hide';
        // An eye, not a ×: it hides every element's picture (a view setting), and a × read as
        // "remove this picture" (a phone pass, 2026-10-14).
        hide.title = 'Hide element images';
        hide.setAttribute('aria-label', 'Hide element images');
        const glyph = document.createElement('span');
        glyph.className = 'material-symbols-outlined';
        glyph.textContent = 'visibility_off';
        hide.appendChild(glyph);
        pressOncePerKey(hide);
        hide.addEventListener('click', (e) => {
          const hadFocus = document.activeElement === hide && e.detail === 0;
          const next = setEditorSettings(getState().registry, { show_element_images: false });
          saveRegistry(next);
          patchSlice('registry', next);
          // The way back is the picture beside the name: focus goes there.
          if (hadFocus) imagesFocusBack('.atlas-header-icon-thumb-btn');
          // The way back named as its controls are: the Show element images button beside the name, and the setting.
          toastManager.info('Element images hidden. To show them again, press Show element images beside the name, or tick it in Settings → Elements.');
        });
        wrap.appendChild(hide);
        detail.appendChild(wrap);
      }
    }

    // A message says who it is from and to, above its text (#526).
    const parties = buildMessageParties(el);
    if (parties) detail.appendChild(parties);

    // A Work item's packet: its elements and reasons, stepped through with the packet bar.
    const packet = buildWorkPacket(el);
    if (packet) detail.appendChild(packet);

    // keel's stub (conv. 155, I6): the name, the picture and the description, a line
    // saying it is known of, and the fields keel shares on it (PR 117) as read-only
    // rows. Its other fields are unknown, not empty, so they never show, toggle or not.
    if (isKnownOf(el)) {
      const note = document.createElement('p');
      note.className = 'atlas-known-of-note';
      note.dataset.role = 'known-of';
      note.textContent = knownOfLine(nameOrUnnamed(el));
      detail.appendChild(note);
      // The description draws as the element view draws a description: its
      // Markdown by the standard's set, the value as written (trimmed only to
      // ask whether it is empty), in the drawn field's look; a link to an
      // element opens it here, as a field's does.
      const description = typeof el.description === 'string' ? el.description : '';
      if (description.trim()) {
        const text = document.createElement('div');
        text.className = 'atlas-known-of-description atlas-field-value-drawn';
        text.innerHTML = markdownToHtml(description, { breaks: true, owLink: drawElementLink });
        text.addEventListener('click', (e) => {
          const link = (e.target as HTMLElement).closest?.('a');
          if (!link || !text.contains(link) || !link.classList.contains('atlas-element-chip')) return;
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          openDrawnElementLink(link, e.detail === 0);
        });
        detail.appendChild(text);
      }
      // Only filled rows, never filledSections' fallback of a whole first section.
      const shown = new Set(['name', 'description', 'image_url']);
      const shared = (isMessage(el) ? withMessageLead(sectionsFor(el.type)) : sectionsFor(el.type))
        .map(section => ({ ...section, fields: section.fields.filter(f => !shown.has(f.name) && isFieldFilled(el, f.name)) }))
        .filter(section => section.fields.length > 0);
      for (const section of shared) {
        const sectionEl = renderSection(section, el, false);
        if (sectionEl) detail.appendChild(sectionEl);
      }
      const knownRefs = renderReferencedBy(el);
      if (knownRefs) detail.appendChild(knownRefs);
      detail.appendChild(renderFooter(el));
      return;
    }

    // The element NAME is the header's click-to-edit title (convention #80) — so
    // drop the duplicate "Name" field from the schema-rendered Base section.
    // A message's story leads, right after its description (withMessageLead).
    const sections = (isMessage(el) ? withMessageLead(sectionsFor(el.type)) : sectionsFor(el.type))
      .map(section => ({ ...section, fields: section.fields.filter(f => f.name !== 'name') }))
      .filter(section => section.fields.length > 0);
    // During the tour, all-empty sections HIDE (not collapse — a tester's
    // round): a beginner's first element pages show only sections that
    // carry content. If nothing is populated, the first section stays so the
    // page never renders fieldless.
    // Then (Titus): empty FIELDS hide too, not just empty sections — a
    // beginner's element pages show only rows that carry content. A later
    // refinement (Titus): Base shows its FULL field set only on the
    // consul step, where the copy teaches "a set of shared base fields" —
    // the tour-bar stamps `atlas-tour-basefull` for exactly that step.
    // Every later step hides Base's empty rows like any other section.
    // Outside the tour the same rule is the "Hide empty fields" setting (#24).
    const touring = isTourFlagActive();
    if (held.id !== el.id) held = { id: el.id, fields: new Set() };
    for (const s of sections) for (const f of s.fields) if (isFieldFilled(el, f.name)) held.fields.add(f.name);
    // A page with little in it opens short while nobody has chosen what happens to empty fields (`core/short-page.ts`).
    const reg = getState().registry;
    if (visit?.id !== el.id || visit.worldId !== worldId) {
      leaveTie(visit?.tie);
      visit = worldId ? openVisit(worldId, el) : null;
    }
    const short = visit?.little && mayOpenShort(el, getState().data.elements, reg, reg.worlds.find(w => w.id === worldId), touring) ? visit : null;
    if (visit) visit.who = asked;
    // A whole page has no place for what they want: a text in that box is left as with the page, written or told.
    if (!short && visit?.tie?.want) { leaveWant(visit.tie.want); visit.tie.want = null; }
    const here = short ? drawShort(detail, el, sections, short, offers, inRow) : drawWhole(detail, el, sections, touring, inRow);

    // Where it came from: the sentence before the first one, so it stands by the text (`element-detail-grew.ts`).
    const grew = touring ? null : buildGrewLine(el);
    if (grew) {
      // A message's text is its story.
      const field = isMessage(el) ? 'story' : 'description';
      const text = detail.querySelector<HTMLElement>(`.atlas-field[data-field="${field}"]`);
      const first = detail.querySelector('.atlas-detail-section');
      if (text) text.after(grew); else if (first) first.before(grew); else detail.appendChild(grew);
    }

    // Map-specific: the "Local image" row, directly under the image_url row
    // (folder-stored file as map background).
    if (el.type === 'map') {
      // A view-only world keeps no picture of its own in a folder (conv. 149).
      const row = worldIsViewOnly() ? null : buildMapLocalImageRow(el as import('../core/types').WorldMap, toastManager);
      const urlRow = detail.querySelector('[data-field="image_url"]');
      if (row && urlRow) urlRow.insertAdjacentElement('afterend', row);
      else if (row) detail.querySelector('.atlas-detail-section-body')?.appendChild(row);
      // "Map style" goes under the Background colour it can stand in for.
      const styleRow = buildMapStyleRow(el as import('../core/types').WorldMap, toastManager);
      const bgRow = detail.querySelector('[data-field="background_color"]');
      if (bgRow) bgRow.insertAdjacentElement('afterend', styleRow);
      else if (row) row.insertAdjacentElement('afterend', styleRow);
      else detail.querySelector('.atlas-detail-section-body')?.appendChild(styleRow);
    }

    // "Upload picture" (#154): under the image_url row, only in an online
    // world this browser can write to (a local world has no host for it).
    // A local world says when it could (#282), with Make online at hand: a
    // word about the image URL row, so it shows only where that row does
    // (Hide empty fields hides an empty one, and the word with it).
    const pictureEntry = pictureWorld();
    if (!isTourFlagActive()) {
      const urlRow = detail.querySelector('[data-field="image_url"]');
      if (pictureEntry) {
        const row = buildPictureUploadRow(el, pictureEntry, toastManager);
        // Where Show all fields brought the image URL below it, the row stays above: nothing there moves.
        if (urlRow && !(short?.lead && !short.lead.has('image_url'))) urlRow.insertAdjacentElement('afterend', row);
        else detail.querySelector('.atlas-detail-section-body')?.appendChild(row);
      } else if (urlRow && pictureLaterWorld()) {
        urlRow.insertAdjacentElement('afterend', buildPictureLaterRow(toastManager));
      }
    }

    // Zone-specific sections (visuals + markers) — DESIGN_ZONES.md §4.4.
    if (el.type === 'zone') {
      for (const node of buildZoneSections(el as import('../core/types').Zone, toastManager)) {
        detail.appendChild(node);
      }
    }

    // Custom fields (D9): user-defined x_/shadow_ extension fields — render
    // what's there, let the user add more. Always present (the add row is
    // the feature's discoverability) — EXCEPT during the tour: a beginner's
    // first pages should not offer schema extension (precision audit #2,
    // Titus-blessed 2026-07-20). A view-only world shows only the rows it has.
    const customFields = isTourFlagActive() ? null : buildCustomFieldsSection(el, short ? !short.lead : unchosen(el) && !visit?.empties);
    // On a short page an empty section of one's own fields waits behind Show all fields, as every empty field does.
    if (customFields && !(short && !short.lead && !holdsCustomFields(el))) detail.appendChild(customFields);

    // Files: kept on OnlyWorlds with the element, so an online
    // world only. The card reads and repaints itself (element-detail-files).
    const filesEntry = filesWorld();
    if (filesEntry && !isTourFlagActive()) detail.appendChild(buildFilesSection(el, filesEntry, toastManager));

    // A Character's Records (the record profile): the runs of any game they
    // took part in, above the exhaustive reverse-reference scan.
    const records = buildRecordsSection(el);
    if (records) detail.appendChild(records);

    const refs = renderReferencedBy(el, { above: here || asked });
    if (refs) detail.appendChild(refs);

    detail.appendChild(renderFooter(el, !short || short.lead !== null));
    // Asked once the page stands: one drawn and drawn again in the same breath leaves it to the second.
    if (sentenceWaits(el.id)) setTimeout(() => openSentence(detail, el), 0);

    // Restore previous scrollTop after the body has laid out. scrollTop set on
    // an empty/unrendered body is silently dropped, hence queueMicrotask.
    const restoreTop = scrollMemory.get(el.id);
    if (typeof restoreTop === 'number' && restoreTop > 0) {
      queueMicrotask(() => { body.scrollTop = restoreTop; });
    }
  }


  /** A sentence came for this one's Description: the editor over it, whatever the page shows of it and however fields are edited. */
  function openSentence(detail: HTMLElement, el: Element): void {
    if (!detail.isConnected) return;
    const s = takeSentence(el.id);
    if (!s) return;
    const now = (): unknown => getState().data.elements.find(e => e.id === el.id)?.description;
    const row = detail.querySelector<HTMLElement>('[data-field="description"]');
    const held = now();
    const worldId = getState().active?.worldId ?? '';
    // A text typed in the box here whose save failed is the one they see: the sentence goes to its end, and both are written.
    const waiting = waitingText(worldId, el.id);
    // Somebody else's text stands in question there: that comes first, and the sentence is still where it came from.
    if (waiting !== null && waitingAsks(worldId, el.id)) return;
    // Never the box itself: with the caret in it the page would not draw what was just saved.
    const door = row?.querySelector<HTMLElement>('[role="button"]') ?? target.querySelector<HTMLElement>('[data-role="element-name"]');
    openFieldEditPopover({
      anchor: row?.querySelector<HTMLElement>('.atlas-field-value') ?? row ?? detail,
      ...(door ? { focusBack: door } : {}),
      label: humanizeFieldName('description'),
      value: withSentence(waiting ?? (typeof held === 'string' ? held : ''), s.text),
      widget: 'text-long',
      onSave: async (next) => {
        await persistFieldPatch(el, 'description', next);
        // It leaves the spot it came from only once this text has it: a write that failed is said, not thrown.
        if (waiting !== null && typeof next === 'string' && now() === next) waitingLanded(worldId, el.id);
        if (holdsSentence(now(), s.text)) s.kept();
      },
    });
  }

  /** Every field, or the filled ones alone where empty ones hide; answers whether who is at a Location was drawn. */
  function drawWhole(detail: HTMLElement, el: Element, all: SectionLayout[], touring: boolean, inRow?: ReadonlySet<string>): boolean {
    const hideEmpty = touring || emptyAway(el, getState().data.elements, getState().registry, visit?.empties ?? false);
    let sections = all;
    let hiddenCount = 0;
    // Who is at a Location comes before what can be written about it. In the tour it stays among what links here, where its step points.
    const here = touring ? null : renderLocatedHere(el, inRow);
    if (here) detail.appendChild(here);
    if (hideEmpty) {
      const baseFull = touring && document.body.classList.contains('atlas-tour-basefull');
      const filled = filledSections(sections, el, { keepFirstWhole: baseFull, keep: unchosen(el) && !touring ? new Set([...held.fields, ...stillAsked(el)]) : held.fields });
      sections = filled.sections;
      hiddenCount = filled.hidden;
    }
    // The setting's own switch, over the whole list in both states (#24): the empty ones stand between the filled, each at
    // its own spot, so one press above them is under the hand that opened it. Not in the tour.
    if (!touring) {
      // The same number either way: what stays in sight is in neither.
      const emptyCount = hideEmpty ? hiddenCount : unchosen(el) ? filledSections(all, el, { keep: new Set([...held.fields, ...stillAsked(el)]) }).hidden : emptyIn(sections, el);
      if (emptyCount > 0) detail.appendChild(buildEmptyFieldsToggle(hideEmpty, emptyCount, unchosen(el) ? visit : null));
    }
    sections.forEach((section) => {
      // Base collapses like every other section (Titus — it was the
      // one hardcoded always-expanded section, in tour and tool alike).
      const sectionEl = renderSection(section, el, false);
      if (sectionEl) detail.appendChild(sectionEl);
    });
    // A text typed here and not written is shown whatever the page: in Description's own row, or over the
    // sections where that row is folded away or hidden.
    const waiting = visit && !touring ? buildWaiting(visit, el) : null;
    const row = detail.querySelector<HTMLElement>('.atlas-field[data-field="description"]');
    if (waiting && row && waiting.box) row.replaceWith(waiting.node);
    else if (waiting && row) row.after(waiting.node);
    else if (waiting) detail.querySelector('.atlas-detail-section')?.before(waiting.node);
    return here !== null;
  }

  /** Nobody has chosen what empty fields do, and this page keeps them away by itself: a press here is for this opening. */
  const unchosen = (el: Element): boolean =>
    getState().registry.editor_settings?.hide_empty_fields == null && emptyAway(el, getState().data.elements, getState().registry, false);

  const emptyIn = (sections: readonly SectionLayout[], el: Element): number =>
    sections.reduce((n, s) => n + s.fields.filter(f => !isFieldFilled(el, f.name)).length, 0);

  /** On a short page what a Character wants stands under the question it was asked by; the whole page calls the field by its name. */
  function askOver(box: HTMLElement, el: Element): void {
    const row = box.querySelector<HTMLElement>(`.atlas-field[data-field="${WANT_FIELD}"]`);
    const label = row?.querySelector<HTMLElement>('.atlas-field-label');
    if (!row || !label) return;
    const was = humanizeFieldName(WANT_FIELD);
    const question = wantQuestion(el);
    const words = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    for (let n = words.nextNode(); n; n = words.nextNode()) if (n.textContent?.trim() === was) n.textContent = question;
    // Its text is drawn, so the label is the button that opens it.
    if (label.hasAttribute('aria-label')) label.setAttribute('aria-label', `${question} Press to edit`);
  }

  /**
   * A page with little in it (`element-detail-short.ts`): what it holds and Description, how it belongs, and
   * Show all fields at the foot. Pressed, the rest stands under the press, with the page's own switch over it,
   * so nothing above moves. Its sections don't fold: a fold kept from another page would hide the box.
   * What somebody came to say stands first: `offers`, what may be made of it, come after that and how it belongs.
   */
  function drawShort(detail: HTMLElement, el: Element, all: SectionLayout[], v: PageVisit, offers: readonly HTMLElement[], inRow?: ReadonlySet<string>): boolean {
    readWritten(v, el);
    const written = buildWritten(v);
    if (written) detail.appendChild(written);
    const belong = buildBelong(v, el);
    // What the lines under the box have just filled, they say themselves.
    const said = (f: string): boolean => v.ticked.has(f) || v.titled.has(f) || (f === WANT_FIELD && wantSays(v.tie?.want, el));
    const shown = v.lead ?? new Set([...held.fields].filter(f => !said(f)).concat('description'));
    const { lead, rest } = splitSections(all, shown);
    const here = renderLocatedHere(el, inRow);
    // The four fields its title says are left out, and a title has no room for a sentence: it stands under the title, which names the two.
    const whole = v.titled.size > 0 ? buildTieWhole(el) : null;
    if (whole) {
      detail.appendChild(whole.sentence);
      const title = target.querySelector<HTMLElement>('[data-role="element-name"]');
      if (title) shortenTitle(title, el, whole.title);
    }
    // A tick here adds to who is at a Location: under the ticks it grows without moving them.
    if (here && !belong) detail.appendChild(here);
    for (const section of lead) {
      const sectionEl = renderSection(section, el, true);
      // The first box needs no word over it, and stood under the same word twice once the rest was open.
      // Nor does the box that holds what they want alone: the question stands over the answer, as it was asked.
      const wants = el.type === 'character' && section.fields.some(f => f.name === WANT_FIELD && isFieldFilled(el, f.name));
      if (section === lead[0] || (wants && section.fields.every(f => f.name === WANT_FIELD))) sectionEl?.classList.add('atlas-short-lead');
      if (wants && sectionEl) askOver(sectionEl, el);
      if (sectionEl) detail.appendChild(sectionEl);
    }
    const description = detail.querySelector<HTMLElement>('.atlas-field[data-field="description"]');
    const box = v.box ? buildDescriptionBox(v, el) : null;
    if (box) description?.replaceWith(box);
    if (belong) (box ?? description)?.after(belong);
    detail.append(...offers);
    if (v.lead) {
      const empty = emptyIn(all, el);
      if (empty > 0) detail.appendChild(standInForShowAll(buildEmptyFieldsToggle(false, empty, v)));
      for (const section of rest) {
        const sectionEl = renderSection(section, el, false);
        if (sectionEl) detail.appendChild(sectionEl);
      }
    } else {
      detail.appendChild(buildShowAll(v, shown, redrawVisit));
    }
    if (here && belong) detail.appendChild(here);
    return here !== null;
  }

  /**
   * "12 empty fields hidden · Show them", or "Hide the 12 empty fields": the
   * Hide empty fields setting (#24), flipped where the rows are. The same
   * switch sits in Settings, Elements. `v`: nobody has chosen, so the press is for this opening alone, and beside it
   * stands the one that is for every page.
   */
  function buildEmptyFieldsToggle(hiding: boolean, count: number, v: PageVisit | null = null): HTMLElement {
    const line = document.createElement('div');
    line.className = 'atlas-empty-fields-toggle';
    const fields = `${count} empty field${count === 1 ? '' : 's'}`;
    if (hiding) {
      const note = document.createElement('span');
      note.textContent = `${fields} hidden`;
      line.append(note, document.createTextNode(' · '));
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'atlas-btn-ghost';
    btn.dataset.action = hiding ? 'show-empty-fields' : 'hide-empty-fields';
    btn.textContent = hiding ? (count === 1 ? 'Show it' : 'Show them')
      : count === 1 ? 'Hide the empty field' : `Hide the ${fields}`;
    const choose = (hide: boolean): void => {
      const next = setEditorSettings(getState().registry, { hide_empty_fields: hide });
      saveRegistry(next);
      patchSlice('registry', next);
    };
    btn.addEventListener('click', e => {
      if (!v) { choose(!hiding); return; }
      v.empties = hiding;
      // On a page that opened short the rest goes as it came.
      if (!hiding) v.lead = null;
      rememberWhole(v.id, hiding);
      redrawVisit();
      // The press stands where it stood: by keys the focus stays on it.
      if (e.detail === 0) target.querySelector<HTMLElement>('.atlas-empty-fields-toggle button')?.focus({ preventScroll: true });
    });
    line.appendChild(btn);
    // The press beside it comes where this one stood: the second of a double press, or a key held down, was never meant
    // for it. And a field left by this very press saves first: the page waits for the press to land.
    if (v) {
      line.setAttribute(LIVE, '');
      pressOncePerKey(line);
      line.addEventListener('click', e => { if (e.detail > 1) e.stopPropagation(); }, true);
    }
    if (v && !hiding) {
      const every = document.createElement('button');
      every.type = 'button';
      every.className = 'atlas-btn-link';
      every.dataset.action = 'show-empty-everywhere';
      every.textContent = 'Show them on every page';
      every.addEventListener('click', () => choose(false));
      line.append(document.createTextNode(' '), every);
    }
    return line;
  }

  function buildWayHome(worldId: string, name: unknown): HTMLElement {
    const a = document.createElement('a');
    a.className = 'atlas-header-home';
    a.dataset.role = 'way-home';
    a.href = homeHash(worldId);
    a.title = 'Back to Home';
    const sign = document.createElement('span');
    sign.className = 'material-symbols-outlined';
    sign.setAttribute('aria-hidden', 'true');
    sign.textContent = 'chevron_left';
    const words = document.createElement('bdi');
    // A foreign world.json may hold anything for a name.
    const own = typeof name === 'string' ? name.trim() : '';
    words.textContent = own || 'Home';
    a.setAttribute('aria-label', own ? `Back to Home, ${own}` : 'Back to Home');
    // Pressed out of a field: that saves first, and the page waits for the press to land.
    a.setAttribute(LIVE, '');
    a.append(sign, words);
    return a;
  }

  // ====== Footer ======

  /** `id`: a page just begun leaves its long code to Show all fields. */
  function renderFooter(el: Element, id = true): HTMLElement {
    const meta = document.createElement('div');
    meta.className = 'atlas-detail-meta';
    // relativeTime: the same element read "2d ago" on home and a raw
    // locale dump here. Tooltip keeps the exact stamp; empty/invalid fall back.
    const updatedRel = relativeTime(el.local_updated_at);
    const updated = updatedRel
      ? `<span title="${escapeText(new Date(el.local_updated_at!).toLocaleString())}">${escapeText(updatedRel)}</span>`
      : '—';
    const syncedRel = relativeTime(el.server_updated_at);
    const synced = syncedRel
      ? `<span title="${escapeText(new Date(el.server_updated_at!).toLocaleString())}">${escapeText(syncedRel)}</span>`
      : 'Not synced';
    // A world with no server has nothing to say of one: "Not synced" there read as something that had failed.
    const { registry, active } = getState();
    const server = !!el.server_updated_at || registry.worlds.find(w => w.id === active?.worldId)?.state === 'api-linked';
    meta.innerHTML = `
      ${id ? `<div>ID: <code>${escapeText(el.id)}</code></div>` : ''}
      <div>Updated locally: ${updated}</div>
      ${server ? `<div>Server: ${synced}</div>` : ''}
    `;
    const trail = trailBox(el);
    if (trail) meta.append(trail);
    return meta;
  }

  /**
   * The trail's lines in a box that repaints itself when keel's read of the element answers
   * (`sync/element-doors.ts`: a pulled copy holds no door record), and lets go once off the page.
   */
  function trailBox(el: Element): HTMLElement | null {
    const state = getState();
    const entry = state.registry.worlds.find(w => w.id === state.active?.worldId);
    if (entry?.state !== 'api-linked' || !el.server_updated_at || isKnownOf(el)) return null;
    const box = document.createElement('div');
    box.style.display = 'contents';
    const paint = () => box.replaceChildren(...(trailLines(el, doorsNow(entry, el.type, el.id)) ?? []));
    paint();
    // Built before the page attaches it; an answer lands in a later task, when the box is on the page.
    onDoorsChanged(paint, () => box.isConnected);
    void refreshDoors(entry, el.type, el.id, el.server_updated_at);
    return box;
  }

  /**
   * Where it has been on OnlyWorlds (#760): the newest door, then the rest. A synced world
   * only, as the agent mark: a folder can carry keel's fields from another time. An element
   * with no baseline is not on OnlyWorlds yet (never sent, or its baseline cleared), whatever
   * old fields it carries. A keel stub says nothing of the element's own writes.
   */
  function trailLines(el: Element, read: DoorRead | null): HTMLElement[] | null {
    const steps = doorTrail(el, read);
    if (steps.length === 0) return null;
    const step = (s: TrailStep) => {
      const when = relativeTime(s.at);
      return when
        ? `${escapeText(s.where)}, <span title="${escapeText(new Date(s.at).toLocaleString())}">${escapeText(when)}</span>`
        : escapeText(s.where);
    };
    const last = document.createElement('div');
    last.dataset.role = 'door-trail';
    last.innerHTML = `On OnlyWorlds: last shaped ${step(steps[0])}`;
    if (steps.length === 1) return [last];
    const before = document.createElement('div');
    before.dataset.role = 'door-trail-before';
    before.innerHTML = `Before that: ${steps.slice(1).map(step).join(' · ')}`;
    return [last, before];
  }

  const unsubState = subscribe(render);
  const unsubHash = onHashChange(render);
  render();
  return () => {
    alive = false;
    unsubState();
    unsubHash();
    renderDeferred = false;
    target.removeEventListener('focusout', onFocusOut);
    target.removeEventListener('blur', onBlurCapture, true);
    target.removeEventListener('pointerdown', notePress, true);
    target.removeEventListener('keydown', notePress, true);
    // Leaving the room with a field focused: the room is taken down before this page's render
    // hears the route, so blur the field here, its commit running while it is on the page (after
    // the listeners above are off, so no redraw is queued on a page that is gone).
    if (isEditingIn(target)) (document.activeElement as HTMLElement | null)?.blur();
    leaveTie(visit?.tie);
    leaveWho(who);
    dropMark();
  };
}


