/**
 * World Home — the default landing room for an active world.
 *
 * Rebuild (workplan D2): a COVER PAGE with a STUDY-DESK
 * spine. The world as a book you just opened — identity hero (cover image
 * when set, name, description), quiet text-links, one woven stat line — then
 * re-entry: a "Continue"
 * strip (last writing / last map / last edit) and a tight Recent list whose
 * rows route to the room the element actually lives in.
 *
 * Killed from the pre-D2 layout (deliberate, see workplan H2-H6):
 * the local-only/api-linked + count chips, the 18-tile count-card grid,
 * the compact timeline-mini (revisit after the charts sitdown), and the
 * boxed quick-action buttons.
 */

import { getState, openingLine, patchSlice, subscribe } from '../core/state';
import { worldIsViewOnly } from '../core/view-only';
import { buildLooseThreads } from './home-loose-threads';
import { setSidebarModePref } from '../core/ui-prefs';
import { ToastManager } from '../ui/toast-manager';
import { PlainError } from '../core/plain-error';
import {
  navigate, writingHash, elementHash, knowledgeHash, shareHash, settingsHash,
} from '../core/router';
import { ElementCreateModal } from '../ui/element-create-modal';
import { openMapTab } from '../tabs/right/map-index-tab';
import { openFieldEditPopover } from '../ui/field-edit-popover';
import { afterPress, pressHeld } from '../ui/press';
import { getActiveStore } from '../core/active-store';
import { requestPushIfLinked } from '../sync/sync-attach';
import { ELEMENT_ICONS } from '../core/constants';
import { nameOrUnnamed, typeName } from '../core/type-words';
import type { Element, ElementType, WorldMap } from '../core/types';
import { isWritingNarrative } from './writing-helpers';
import { openWorldsList } from '../sidebar/worlds-list';
import { escapeText, installRowKeydownActivation, relativeTime } from '../core/dom-utils';
import { dismissTourCard, saveRegistry, updateWorldEntry } from '../registry/registry';
import { keepSafeCard, snoozeUntil } from './home-keepsafe';
import { waitsOnPin } from '../core/saves-online';
import { isSeatWorld, SEAT_SECRET_MISSING_LINE } from '../core/seat';
import { buildLandingLine, type LandingRoom } from './home-landing';
import { downloadWorldFromClick } from '../ui/download-world';
import { hasFolderMode } from '../core/capabilities';
import { currentStep, newestEditFirst } from '../core/guide';
import { doorOf, onDoorChange, pathDots, pathShowing, startPath, worldEmptyForPath } from '../core/guide-path';
import { blockFocusKey, bringInWays, settleAfterDraw } from './home-guide';
import { buildGrowBlock, buildHomeGrid, type GrowBlock } from './home-grow';
import { pinsOf, type GridPins } from '../core/home-grid';
import { isNewcomerAnswered } from '../core/newcomer';
import { isTourFlagActive } from '../tour/tour-flag';
import { timelineHash } from '../core/router';
import { aidsWord, charterLead, findCharter, readingAids } from '../core/charter';
import { canMarkCharter, retireAid } from './element-detail-charter-mark';
import { tableauScope } from '../visualization/timeline/chart-recipe';
import { roomOf, openElementTarget } from '../core/element-room';
import { resolveCalendarLens } from '../core/calendar-lens';
import { extractTemporalNodes } from '../visualization/timeline/data-normalizer';
import { freezeChartBlock } from '../visualization/timeline/chart-freeze';
import { renderChartView } from '../visualization/timeline/chart-static';
import type { ChartConfig } from '../visualization/timeline/types';
import { downloadLabel, isPartialSlice, partialSliceNote } from '../core/provenance';
import { copyLine, worldIsCopiedBy } from '../core/world-copy';
import { MEMORY_WORLD_LINE, isMemoryWorld } from '../core/memory-world';
import { aidsHidden, currentLore, loreWithAids, roomCount, toggleAids } from '../core/parlor-room';
import { proposedCount, proposedRowWord, settledOf } from '../core/review-mark';
import { hiddenRowWord } from '../core/hidden-mark';
import { isMoppetopiaOpen } from '../core/moppetopia';
import { buildHomePicture, type HomePicture } from './home-picture';
import { GRID_CLOSED, GRID_OPEN_ATTR, STRAND_SETTLED } from './home-grid-kinds';
import { focusWaymark, waymarkHasFocus, waymarkOpenIn, waymarkSlot, type WaymarkSlot } from './waymark-slot';
import {
  buildStrandHead, buildStrandPanel, choosePicture, chosenTab, holdStrandRows, notePictureShown, openHeadLatch,
  settleStrandFocus, strandContext, strandFocusKey, tabPanel,
} from './home-strand';
import { guideNoteFocus, setGuideHomeSeat } from '../ui/guide-note';
import { keptSetOf, worldWasRead } from '../sync/sync-attach';
import { keepSafeStrand } from './keepsafe-strand';
import { homeScrollKeeper, type HomeDraw } from './home-scroll';
import {
  buildFindOutFoot, buildFindOutTop, findOutFocusKey, justKnown, leaveFindOutBox, openFindOut, settleFindOutFocus, wireFindOut,
} from './home-find-out';
import { buildHomeMap, openMaps } from './home-map';
import { visitNumber, visitWaiting } from '../core/visit';
import { appWords } from '../core/app-words';
import { isNarrow, isNarrowSidebar, onNarrowChange, openDrawer } from '../layout/narrow-layout';

const CONTENT_ELEMENT_TYPES: ElementType[] = [
  'character', 'location', 'institution', 'object', 'event', 'narrative',
  'family', 'collective', 'species', 'creature', 'phenomenon', 'language',
  'law', 'ability', 'trait', 'title', 'construct', 'relation', 'map',
];

// `roomOf` + the desk click-through moved to `core/element-room.ts`:
// the command palette had re-implemented the jump WITHOUT them and dropped
// every room-owning element into the generic editor. Shared so the two
// surfaces cannot answer the same question differently again.

/** The desk row's verb, derived from the room the row actually opens, so the
 *  label can never promise a room the click does not go to. */
function verbFor(el: Element, worldId: string): string {
  const label = roomOf(el, worldId).label;
  // A view-only world's rooms open to read (conv. 149).
  if (worldIsViewOnly(worldId)) return label === 'writing' ? 'Read' : label === 'map' ? 'Map' : 'Open';
  return label === 'writing' ? 'Write' : label === 'map' ? 'Map' : 'Edit';
}

/** Matching icon, same rule. */
function verbIconFor(el: Element, worldId: string): string {
  const label = roomOf(el, worldId).label;
  if (label === 'writing') return 'edit_note';
  if (label === 'map') return 'map';
  return ELEMENT_ICONS[el.type] ?? 'category';
}

export function mountWorldHome(target: HTMLElement, toasts: ToastManager): () => void {
  target.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'atlas-world-home';
  target.appendChild(root);

  // Saved charts for the home chart strip — fetched once per mount,
  // refreshed on out-of-band changes (save/rename/delete in the Charts room,
  // id-swap migration). null = not loaded yet (strip falls back to the recipe
  // default meanwhile, which is also the no-saved-charts behavior).
  let savedCharts: ChartConfig[] | null = null;
  let chartFetchGen = 0;
  function refreshSavedCharts(): void {
    const gen = ++chartFetchGen;
    const store = getActiveStore();
    if (!store) { savedCharts = []; return; }
    void store.readCharts().then(charts => {
      if (gen !== chartFetchGen) return; // superseded fetch
      savedCharts = charts;
      render();
    }).catch(() => { savedCharts = []; });
  }

  // Home rebuilds only when something it draws from moved: it used to
  // rebuild the cover, chart strip, desk and loose threads on every
  // state notify, ~80 ms a time at Sikelia's size, for sync ticks, toasts and
  // clicks in other panes. A new input the home reads must join this list.
  let lastInputs: unknown[] | null = null;
  // One serialisation per new array (never per notify): the text is the
  // comparison, so a file another tool changed without Atlas's stamp still counts.
  let saidFrom: unknown = null;
  let said = '';
  const elementsSaid = (els: readonly Element[]): string => {
    if (els !== saidFrom) { saidFrom = els; said = JSON.stringify(els); }
    return said;
  };

  // The world's picture (#840's C3): its graph is destroyed before every rebuild and on unmount.
  let picture: HomePicture | null = null;
  // The home that grows: the card (with its grid) or Home's own grid, each destroyed before a rebuild.
  let grow: GrowBlock | null = null;
  let grid: GrowBlock | null = null;
  // A name box or the plain +'s list is open on the grid: a redraw would take it, so it waits until
  // it closes (the code gate's C8), and then runs.
  let owed = false;
  const onGridClosed = (): void => { if (owed) { owed = false; render(); } };
  root.addEventListener(GRID_CLOSED, onGridClosed);
  root.addEventListener(STRAND_SETTLED, () => { lastInputs = null; render(); });
  // The OnlyWorlds mark beside the world's name (Waymark R7): its open fan-out holds a redraw the same way.
  let marks: WaymarkSlot[] = [];
  const dropMarks = (all: boolean): void => {
    marks = marks.filter(m => {
      if (!all && m.el.isConnected) return true;
      m.dispose();
      return false;
    });
  };
  // A redraw held while the fan-out was open runs as it closes: focus goes to the mark it came back to,
  // once the cover is in the page (the end of this render).
  let markHadFocus = false;
  const onMark = (m: WaymarkSlot): void => {
    marks.push(m);
    if (!markHadFocus) return;
    markHadFocus = false;
    queueMicrotask(() => focusWaymark(m));
  };
  // The path closed while this Home was open (Done, ×): the cover's doors come back under the grid in
  // this mount, so the close moves no square; a Home opened fresh draws them above again.
  let pathWasOpen: string | null = null;
  let closedHere: string | null = null;
  // The strand's tab head, decided once per world in this opening (R1): nothing made during the visit
  // adds or removes it. The whole line's Picture shows it on a press.
  const headLatch = openHeadLatch(() => { lastInputs = null; render(); });

  // The room a landing's line took, kept for this opening (`home-landing.ts`).
  const landingRoom: LandingRoom = { worldId: null, height: 0 };

  // Every redraw keeps Home's scroll (1.122.1; 1.122.0 kept it for a tab's press only): read before the
  // draw empties Home, put back once all of it is built and the rows are held, then the draw's focus
  // settles (`home-scroll.ts`). Another world, or a first open, lands at the top.
  const keepScroll = homeScrollKeeper(root, () => getState().active?.worldId ?? null);
  // A Home that was left draws nothing, whoever asks: its charts read answering late, a redraw a press held.
  // Its draw would spend the focus the press that left it asked for (`settleStrandFocus`), and Back then
  // focused nothing.
  let gone = false;
  function render(): void {
    if (gone) return;
    const inNote = guideNoteFocus();
    keepScroll(() => {
      const d = drawHome();
      if (d.drew) seatNote(inNote);
      return d;
    });
    // A control a press asked the focus for stays in sight.
    if (atTheTop && !root.contains(document.activeElement)) root.scrollTop = 0;
  }
  // What somebody left at the foot stands under the world's name in their next visit (`home-find-out.ts`). Which
  // opening of Home this is, by world and visit; and in the first of a visit the page stays at its very top until
  // somebody does something, whatever a draw's own focus or a late part would scroll to.
  let openedFor: { worldId: string; visit: number } | null = null;
  let atTheTop = false;
  const theirs = (): void => { atTheTop = false; };
  const THEIRS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
  for (const kind of THEIRS) window.addEventListener(kind, theirs, { capture: true, passive: true });
  const unwireFindOut = wireFindOut((was, is) => { if (lastInputs) lastInputs = lastInputs.map(v => (v === was ? is : v)); });
  // Atlas left standing open on Home: once the visit is over it opens anew, before anybody presses anything.
  const comeBack = (): void => {
    if (gone || !openedFor || !visitWaiting() || openedFor.visit === visitNumber()) return;
    leaveFindOutBox();
    // Something else of theirs is open, a card with the caret in it: it stays as they left it.
    if (root.querySelector(`[${GRID_OPEN_ATTR}]`) || waymarkOpenIn(root)) return;
    openedFor = null;
    lastInputs = null;
    render();
  };
  const watchBack = setInterval(comeBack, 60_000);
  document.addEventListener('visibilitychange', comeBack);
  window.addEventListener('focus', comeBack);
  // The guide's line, on a narrow window (1.129.0): right under the squares (the picture, or the strand's
  // boxes, where no squares are drawn), so nothing above them moves when it comes or goes.
  function seatNote(focus: HTMLElement | null = null): void {
    const under = ['home-grid', 'home-picture', 'home-strand']
      .map(r => root.querySelector<HTMLElement>(`[data-role="${r}"]`))
      .find(el => el && !el.closest('[hidden]'));
    let host = root.querySelector<HTMLElement>('.atlas-home-guide-seat');
    if (!under) { host?.remove(); setGuideHomeSeat(null); return; }
    if (!host) {
      host = document.createElement('div');
      host.className = 'atlas-home-guide-seat';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', 'polite');
    }
    if (under.nextElementSibling !== host) under.after(host);
    setGuideHomeSeat(host, focus);
  }
  const switchTab = (): void => { lastInputs = null; render(); };
  // A redraw that comes while a press is down would replace the pressed control, and its click would land on
  // nothing (conv. 146): it waits until the press has landed. Where the press went somewhere, this Home is gone by
  // then and draws nothing (`gone`).

  function drawHome(): HomeDraw {
    const s = getState();
    // The lore (core/parlor-room.ts): the world without the parlor's room while
    // it is hidden; its identity moves with the elements and with the switch.
    const lore = currentLore();
    // The elements by what they say, not by the array: every idle sync round
    // patches a fresh array that changed nothing, and a rebuild then swallowed
    // a press on the guide's marks straddling it (conv. 146, the guide's code gate C3).
    const inputs = [s.active, elementsSaid(s.data.elements), s.ui.hideRoom, aidsHidden(), s.data.loading, s.data.loadingProgress?.done, s.registry,
      savedCharts, isTourFlagActive(), s.active ? doorOf(s.active.worldId) : undefined, s.active ? keptSetOf(s.active.worldId) : undefined,
      // A first round read this world from OnlyWorlds: what waits for the whole world may be asked now.
      s.active ? worldWasRead(s.active.worldId) : false,
      // The small map of a phone: its colours, its width, and which map was looked at last.
      isNarrow(), isNarrow() ? s.styles.rules : null, isNarrow() ? openMaps().join() : ''];
    if (lastInputs && inputs.every((v, i) => v === lastInputs![i])) return { drew: false };
    if (root.querySelector(`[${GRID_OPEN_ATTR}]`) || waymarkOpenIn(root)) { owed = true; return { drew: false }; }
    if (root.hasChildNodes() && pressHeld()) { afterPress(render); return { drew: false }; }
    lastInputs = inputs;
    // The strand's control that held the focus, by its key: put back after the draw (S6).
    const strandKept = strandFocusKey(root);
    const findOutKept = findOutFocusKey(root);
    markHadFocus = marks.some(waymarkHasFocus);
    dropMarks(true);
    picture?.destroy();
    picture = null;
    grow?.destroy();
    grow = null;
    grid?.destroy();
    grid = null;
    const active = s.active;
    if (!active) {
      root.innerHTML = '<div class="atlas-pane-empty">No world open. Pick one from the sidebar.</div>';
      return { drew: true };
    }
    const elements = lore;
    // What the world holds is counted without proposed elements (conv. 168):
    // the counts, the cards and the threads read the settled world; Recent shows
    // a proposed element with its word, and the cover says how many apart.
    const settled = settledOf(lore);
    const meta = active.meta;
    const worldId = active.worldId;
    if (openedFor?.worldId !== worldId) {
      openedFor = { worldId, visit: visitNumber() };
      atTheTop = openFindOut(worldId);
    }
    const findOutTop = () => buildFindOutTop(worldId, () => { lastInputs = null; render(); });

    const counts = new Map<string, number>();
    for (const el of settled) {
      if (el.type === 'pin' || el.type === 'marker' || el.type === 'zone') continue;
      counts.set(el.type, (counts.get(el.type) ?? 0) + 1);
    }
    const totalElements = Array.from(counts.values()).reduce((a, b) => a + b, 0);

    const guideFocus = blockFocusKey();
    // While the path is open, nothing above the squares changes with an act: the cover keeps only
    // what acts never change (the name, a description already written), and holds back the count
    // line and "Describe your world" until the path is closed.
    const pathOpen = pathShowing(worldId);
    if (!s.data.loading) {
      if (pathOpen) pathWasOpen = worldId;
      else if (pathWasOpen === worldId) closedHere = worldId;
    }
    const doors: CoverDoors = pathOpen ? 'held' : closedHere === worldId ? 'below' : 'above';
    const onMap = document.activeElement instanceof HTMLElement && document.activeElement.dataset.role === 'home-map' && root.contains(document.activeElement);
    // By keys one stands on a square: the draw gives the focus back to it, unless the act that drew asked for another.
    const onSquare = root.contains(document.activeElement) ? document.activeElement!.closest('[data-role="home-grid"] [data-grid-id]')?.getAttribute('data-grid-id') : null;
    root.innerHTML = '';
    let cover = buildCover(meta, worldId, totalElements, counts, toasts, doors, onMark, onGridClosed, findOutTop());
    root.appendChild(cover);
    const demoLine = buildDemoLine(worldId, toasts);
    if (demoLine) root.appendChild(demoLine);
    const landingLine = buildLandingLine(getState().registry.worlds.find(w => w.id === worldId), landingRoom);
    if (landingLine) root.appendChild(landingLine);
    const homeMap = buildHomeMap(worldId);
    if (homeMap) root.appendChild(homeMap);
    if (onMap) homeMap?.focus({ preventScroll: true });
    if (totalElements === 0 && getState().data.loading) {
      // Empty and still-loading are different truths: during activation the
      // cache is primed async from disk, and showing onboarding meanwhile
      // reads as "your world is empty" (misleading-empty, 2026-07-10).
      const copy = openingLine(getState().data.loadingProgress);
      const loadingEl = document.createElement('section');
      loadingEl.className = 'atlas-home-loading';
      loadingEl.innerHTML = `<p class="atlas-home-loading-copy">${copy}</p>`;
      root.appendChild(loadingEl);
      return { drew: true };
    }
    // The world's picture: after the cover and its lines, above the guide's block, or below it while
    // the path shows, so the card never moves down mid-path (#964's G7).
    // Never ranked while the world is still opening, nor under the tour, whose steps point at Home's own parts.
    // The home that grows: while the world is small, Home's picture is the grid (with its acts); past
    // the grid's height it hands over to today's centred picture, drawn in its place.
    const quiet = s.data.loading || isTourFlagActive();
    // Today's centred picture, drawn right after what gave way to it (Home's grid, or the card's own).
    const centred = (after: () => HTMLElement | null) => (): void => {
      if (quiet || picture) return;
      picture = buildHomePicture(worldId, said);
      if (!picture) return;
      const anchor = after();
      if (anchor?.isConnected) anchor.after(picture.section); else root.appendChild(picture.section);
      picture.mount();
      // The squares may give way long after the draw (the window narrowed): the line goes with them.
      seatNote(guideNoteFocus());
    };
    // A view-only world draws the grid too, with no + square and no targets (home-grow's `gridActsIn`).
    // `strand`: the strand's block, only where this opening's latch drew the strand head (1.121.0).
    const drawPicture = (host: HTMLElement = root, strand: GridPins | null = null): void => {
      if (quiet) return;
      grid = buildHomeGrid(worldId, centred(() => grid?.section ?? null), strand);
      if (!grid) { if (host === root) centred(() => null)(); else centredIn(host); return; }
      // Closed in this mount: the grid stands where the card's grid stood.
      if (doors === 'below') grid.section.setAttribute('data-after-close', '');
      host.appendChild(grid.section);
      grid.mount();
      if (onSquare && !root.contains(document.activeElement)) grid.section.querySelector<HTMLElement>(`[data-grid-id="${CSS.escape(onSquare)}"]`)?.focus({ preventScroll: true });
    };
    // The centred picture straight into the tab's panel (no grid for it to follow).
    const centredIn = (host: HTMLElement): void => {
      if (quiet || picture) return;
      picture = buildHomePicture(worldId, said);
      if (!picture) return;
      host.appendChild(picture.section);
      picture.mount();
    };
    // The strand (S5): its tab head above whichever picture draws, never inside it; the panel not
    // chosen is not built. Where Home draws no picture, the strand draws alone under its heading.
    const redrawNow = (): void => { lastInputs = null; render(); };
    // One reading of the strand per draw, handed to each part (the code gate's C7).
    const strandNow = quiet ? null : strandContext(worldId);
    // The whole line's Picture: the Picture tab, the head shown for the rest of the visit (R8).
    const showPicture = (): void => {
      choosePicture(worldId); headLatch.reveal(worldId); switchTab();
      // The press stands far under the picture: it is brought into sight, its tabs at the top.
      root.querySelector('.atlas-home-tabs')?.scrollIntoView({ block: 'start' });
    };
    const drawWithStrand = (): void => {
      const chosen = chosenTab(worldId, strandNow);
      const head = buildStrandHead(worldId, chosen, switchTab);
      const panel = tabPanel(chosen);
      root.append(head, panel);
      if (chosen === 'strand') { panel.appendChild(buildStrandPanel(worldId, { alone: false, redraw: redrawNow, context: strandNow, showPicture })); return; }
      drawPicture(panel, strandNow ? pinsOf(strandNow.strand) : null);
      if ((grid && !grid.section.hidden) || picture) return;
      head.remove();
      panel.replaceWith(buildStrandPanel(worldId, { alone: true, redraw: redrawNow, context: strandNow, showPicture }));
    };
    // The tour: tutorial-state cards computed from world contents —
    // the core create pair, then the next wave / room CTAs. Renders nothing
    // for a built-out (or dismissed-out) world — and never on a VIEW-ONLY
    // world (inviting creates that can only toast is noise, not teaching).
    const viewOnly = worldIsViewOnly(worldId);
    // The keep-safe card (1.17, contract §6.1), last on Home since 1.176.0, in the guide's
    // chrome; a world kept only in this browser asks for a copy. Built first:
    // while it asks, the guide's copy dot stays dark, so the two never disagree.
    // The keep-safe card counts every change since the last copy, the reading aids' too, whatever the switch (the code gate's C4).
    const keep = buildKeepSafe(worldId, settledOf(loreWithAids()), toasts);
    // The card's grid gave way (decided at its mount, before a paint): with no squares to keep still,
    // the cover draws its doors above the card again, as on a world past its first steps.
    const handOver = (): void => {
      if (doors === 'held' && cover.isConnected) {
        // An open fan-out on the name is never swapped away under the person: the redraw after it closes hands over.
        // lastInputs is cleared so that redraw draws, though none of Home's inputs moved (the second code gate's D3).
        if (waymarkOpenIn(cover)) { lastInputs = null; owed = true; centred(() => tour?.section ?? null)(); return; }
        markHadFocus = marks.some(waymarkHasFocus);
        const full = buildCover(meta, worldId, totalElements, counts, toasts, 'above', onMark, onGridClosed, findOutTop());
        cover.replaceWith(full);
        cover = full;
        dropMarks(false);
      }
      centred(() => tour?.section ?? null)();
    };
    const tour: GrowBlock | null = viewOnly ? null : buildTour(worldId, toasts, handOver);
    // While the path shows, the picture draws below the block, so the card never moves down mid-path (G7),
    // and nothing moves at a first press either (the gate's C10). The keep-safe card stands last
    // of all, its warning never held back for a path someone may not finish (C2), except while the card itself
    // carries its ways (the copy step, not yet done): one voice for a copy.
    // The card carries the grid while the path shows; Home's own picture draws only without it.
    const pathUp = !!tour;
    let bringIn: HTMLElement | null = null;
    if (tour) { root.appendChild(tour.section); tour.mount(); grow = tour; }
    // The path closed in this mount (`doors === 'below'`): the tab head waits for Home's next opening, as
    // the count line does, so the close moves no square (DESIGN_HOME "Nothing above the squares moves").
    // R1: this opening's shape, decided at its first loaded draw on any branch and held for the visit,
    // `strandTabShows` included (the 1.120.0 code gate's C3): a pull that gives or takes the strand, or
    // a role kept by the first round, never adds or takes the head mid-visit.
    else if (!quiet && doors !== 'below' && strandNow && headLatch.read(strandNow) !== 'picture') {
      // The head as this opening decided it; without one, the strand alone, its card the first heading.
      if (headLatch.read(strandNow) === 'head') drawWithStrand();
      else root.appendChild(buildStrandPanel(worldId, { alone: true, heading: false, redraw: redrawNow, context: strandNow, showPicture }));
      // A world with nothing yet keeps its way in from what someone already has (the retired path's
      // second door, #964), Quiet under the boxes: the strand's card is the screen's main act.
      if (!viewOnly && worldEmptyForPath()) {
        const have = document.createElement('section');
        have.className = 'atlas-home-have';
        have.setAttribute('data-role', 'home-bring-in');
        const line = document.createElement('p');
        line.className = 'atlas-home-have-line';
        line.textContent = 'Already have a world file or notes?';
        have.append(line, bringInWays(worldId, toasts, true));
        root.appendChild(have);
        bringIn = have;
      }
    }
    else {
      // The picture with no head is this world's Picture tab: a strand pulled later never takes it (C4).
      // Not where the tab only waits for the next opening: that opening picks its tab by the rule.
      if (!quiet && doors !== 'below') notePictureShown(worldId);
      drawPicture();
    }
    if (doors === 'below') {
      const under = buildCoverDoors(meta, worldId, counts, toasts);
      if (under) root.appendChild(under);
    }
    if (totalElements > 0) drawLower(settled, elements, worldId);
    // Last of all: it is about where the world is kept, and stood in the middle of the world.
    if (keep && !tour?.section.hasAttribute('data-holds-copy')) root.appendChild(keep);
    // The strand's rows held at their tallest this visit (W5), on the whole draw, so the scroll put back
    // after it is never clamped short; the focus settles after that, its own scroll then moving the page
    // only to bring a control into view (1.122.1).
    holdStrandRows(root, worldId);
    return { drew: true, settle: () => { settleAfterDraw(tour?.section ?? bringIn, guideFocus); settleStrandFocus(root, strandKept); settleFindOutFocus(root, findOutKept); } };
  }

  /** Below Home's picture: the chart strip, the desk and the loose threads, for a world holding something. */
  function drawLower(settled: readonly Element[], elements: readonly Element[], worldId: string): void {
    // The chart strip (the "starred chart") — the shape of the world's
    // history between the cover and the desk (timeline-mini's old slot, now
    // the real chart pipeline: first saved chart, else the recipe default).
    const chartStrip = buildChartStrip(settled, worldId, savedCharts ?? []);
    if (chartStrip) root.appendChild(chartStrip);
    const findOut = buildFindOutFoot(worldId);
    if (findOut) root.appendChild(findOut);
    const desk = buildDesk(elements, worldId);
    if (desk) root.appendChild(desk);
    // Loose threads (2026-07-24) — a quiet band of the world's cheap gaps
    // (unmapped locations, undated events, unlinked characters), each expanding
    // to the exact flagged elements. Sits at the very bottom of home (Titus's
    // placement call); renders nothing when the world is fully woven.
    const threads = buildLooseThreads(settled, worldId);
    if (threads) root.appendChild(threads);
  }

  const onChartsChanged = (): void => refreshSavedCharts();
  window.addEventListener('atlas:charts-changed', onChartsChanged);
  refreshSavedCharts();
  const unsub = subscribe(render);
  const unsubNarrow = onNarrowChange(render);
  // A door's press is memory, not state: it redraws through its own listener (#964).
  const unsubDoor = onDoorChange(render);
  render();
  return () => {
    gone = true;
    clearInterval(watchBack);
    document.removeEventListener('visibilitychange', comeBack);
    window.removeEventListener('focus', comeBack);
    for (const kind of THEIRS) window.removeEventListener(kind, theirs, true);
    unwireFindOut();
    setGuideHomeSeat(null);
    root.removeEventListener(GRID_CLOSED, onGridClosed);
    dropMarks(true);
    window.removeEventListener('atlas:charts-changed', onChartsChanged);
    unsub();
    unsubNarrow();
    unsubDoor();
    picture?.destroy();
    picture = null;
    grow?.destroy();
    grow = null;
    grid?.destroy();
    grid = null;
  };
}

// ---- The chart strip --------------------------------------------------

/**
 * A static render of the world's chart on the cover: the FIRST saved chart
 * when one exists (saving a chart is the "starring" act for v1), else the
 * TABLEAU — the same default the Charts room lands on (Titus set a home
 * location and couldn't find it here: the old Story-recipe default could
 * never include a location). Every node carries a ref, so a click lands in
 * the Charts room FOCUSED on that element. Hidden below 3 dated nodes.
 */
function buildChartStrip(elements: readonly Element[], worldId: string, savedCharts: ChartConfig[]): HTMLElement | null {
  // ALWAYS the tableau (Titus: "home charts feel a bit random") — the
  // strip previews exactly what the Charts room opens to. One mental model:
  // home is the zoomed-out truth, the room is the same picture with controls.
  // Saved charts no longer hijack the strip (savedCharts[0] used to replace it
  // wholesale, so an old experiment silently owned the home); they ride below
  // as chips into the room's gallery.
  // The strip must SPEAK THE SAME CALENDAR as the room it previews. The freeze
  // resolves a chart's own `calendarId` strictly (correct there: a saved chart
  // must not adopt a calendar minted after it was saved), so a synthetic chart
  // with no id froze to bare numbers while the Charts room — which resolves the
  // world's active lens with `fallbackToOnly` — showed era words. Same world,
  // two answers, one screen apart, and first-run visible on any world holding
  // exactly one calendar. Resolving it here keeps "home is the zoomed-out
  // truth, the room is the same picture with controls" actually true.
  const activeCalendarId = getState().registry.worlds.find(w => w.id === worldId)?.active_calendar_id;
  const homeLens = resolveCalendarLens([...elements], activeCalendarId,
    { fallbackToOnly: true, world: getState().active?.worldId === worldId ? getState().active?.meta : undefined });
  const chart: ChartConfig = {
    schema_version: 1,
    id: 'home-tableau',
    name: 'Tableau',
    axis: { kind: 'time', direction: 'both' },
    scope: tableauScope(extractTemporalNodes([...elements])),
    render: '2d',
    ...(homeLens ? { calendarId: homeLens.id } : {}),
  };
  const frozen = freezeChartBlock(chart.id, 'home-chart-strip', [chart], [...elements], new Set(elements.map(e => e.id)));
  if (!frozen || frozen.nodes.length < 3) return null;

  const section = document.createElement('section');
  section.className = 'atlas-home-charts';
  const title = document.createElement('button');
  title.type = 'button';
  title.className = 'atlas-home-section-title atlas-home-charts-title';
  title.title = 'Open the Charts room';
  title.innerHTML = `Charts <span class="material-symbols-outlined">arrow_forward</span>`;
  title.addEventListener('click', () => navigate(timelineHash(worldId)));
  section.appendChild(title);

  const view = renderChartView(frozen, {
    height: 170,
    layout: 'strip',
    onRef: (ref) => navigate(timelineHash(worldId, ref)),
  });
  section.appendChild(view);

  if (savedCharts.length > 0) {
    const row = document.createElement('div');
    row.className = 'atlas-home-saved-charts';
    const label = document.createElement('span');
    label.className = 'atlas-home-saved-charts-label';
    label.textContent = 'Saved';
    row.appendChild(label);
    for (const saved of savedCharts) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'atlas-home-saved-chart-chip';
      chip.textContent = saved.name;
      chip.title = 'Open in the Charts room';
      chip.addEventListener('click', () => navigate(timelineHash(worldId)));
      row.appendChild(chip);
    }
    section.appendChild(row);
  }
  return section;
}

// ---- The cover -------------------------------------------------------------

function buildCover(
  meta: NonNullable<ReturnType<typeof getState>['active']>['meta'],
  worldId: string,
  totalElements: number,
  counts: Map<string, number>,
  toasts: ToastManager,
  doors: CoverDoors = 'above',
  onMark?: (m: WaymarkSlot) => void,
  onMarkClose?: () => void,
  /** What somebody left here to find out, or the way back to it. */
  findOut: ReturnType<typeof buildFindOutTop> = null,
): HTMLElement {
  const cover = document.createElement('section');
  cover.className = 'atlas-home-identity';

  // Cover image (T-H7) — only when the world has one; never a placeholder box.
  const imageUrl = (meta as { image_url?: string }).image_url;
  if (imageUrl) {
    const banner = document.createElement('div');
    banner.className = 'atlas-home-cover';
    banner.style.backgroundImage = `url(${JSON.stringify(imageUrl)})`;
    cover.appendChild(banner);
  }

  const identity = document.createElement('div');
  // View-only worlds: the empty-description INVITE is withheld (the
  // write would only toast); an existing description still renders plainly.
  // The name and an existing description read plainly there too (conv. 149).
  const viewOnly = worldIsViewOnly(worldId);
  const descriptionMarkup = meta.description
    ? viewOnly
      ? `<p class="atlas-home-world-description">${escapeText(meta.description)}</p>`
      : `<p class="atlas-home-world-description atlas-home-clickable" data-edit="description" role="button" tabindex="0">${escapeText(meta.description)}</p>`
    : viewOnly || doors !== 'above' || findOut?.line || justKnown(worldId)
      ? ''
      : DESCRIBE_PROMPT;
  identity.innerHTML = viewOnly ? `
    <h1 class="atlas-home-world-name">${escapeText(meta.name)}</h1>
    ${descriptionMarkup}
  ` : `
    <h1 class="atlas-home-world-name atlas-home-clickable" data-edit="name" title="Rename it here only; the online name is in Settings."><span class="atlas-home-identity-edit" role="button" tabindex="0" aria-describedby="atlas-home-rename-hint">${escapeText(meta.name)}</span></h1>
    <span id="atlas-home-rename-hint" hidden>Rename it here only; the online name is in Settings.</span>
    ${descriptionMarkup}
  `;
  // The OnlyWorlds mark after the name, in a row with it, never inside the click-to-rename h1.
  const heading = identity.querySelector('.atlas-home-world-name');
  if (heading && onMark) {
    const row = document.createElement('div');
    row.className = 'atlas-home-name-row';
    heading.replaceWith(row);
    const mark = waymarkSlot(worldId, null, onMarkClose);
    // On a phone the list of worlds lies behind the strip: here it is beside the name, as the sidebar has it at a desk.
    const list = document.createElement('button');
    list.type = 'button';
    list.className = 'atlas-icon-btn atlas-home-worlds-btn';
    list.setAttribute('data-action', 'home-worlds');
    list.setAttribute('aria-label', 'All your worlds');
    list.title = 'All your worlds';
    list.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">expand_more</span>';
    list.addEventListener('click', openWorldsList);
    row.append(heading, mark.el, list);
    onMark(mark);
  }
  // Right under the name; a description somebody wrote keeps its place, and it comes under that.
  if (findOut) {
    const written = meta.description ? identity.querySelector('.atlas-home-world-description') : null;
    (written ?? identity.querySelector('.atlas-home-name-row') ?? heading)?.after(findOut.el);
  }
  // A copy that is one Character's view, or the public one (folder spec §4.2, R1).
  const sliceNote = partialSliceNote(meta);
  if (sliceNote) identity.insertAdjacentHTML('beforeend', `<p class="atlas-home-slice-note" data-role="slice-note">${escapeText(sliceNote)}</p>`);
  // A view-only copy (conv. 177) says what it is and where the world itself is.
  const copyEntry = getState().registry.worlds.find(w => w.id === worldId);
  if (copyEntry?.copy_of) {
    const copy = copyEntry.copy_of;
    const worldHere = getState().registry.worlds.some(w => w.id !== worldId && !w.copy_of && worldIsCopiedBy(w, copy));
    identity.insertAdjacentHTML('beforeend', `<p class="atlas-home-slice-note" data-role="copy-note">${escapeText(isMemoryWorld(copyEntry) ? MEMORY_WORLD_LINE : copyLine(meta.name, copy, worldHere))}</p>`);
  }
  // The world's reading aids, first (the charter profile's rule 2): the Charter,
  // the Guide, the Domains, each linked; what is absent draws nothing.
  const aids = buildReadingAids(meta, worldId);
  if (aids) identity.appendChild(aids.block);
  cover.appendChild(identity);

  const nameEl = identity.querySelector<HTMLElement>('[data-edit="name"]');
  const descEl = identity.querySelector<HTMLElement>('[data-edit="description"]');
  // The heading keeps its role: the name inside it is the button a keyboard
  // reaches, and the editor's anchor, so Escape gives focus back to it.
  const nameBtn = nameEl?.querySelector<HTMLElement>('.atlas-home-identity-edit') ?? nameEl;
  if (nameEl && nameBtn) nameEl.addEventListener('click', () => openIdentityEdit('name', meta.name, nameBtn, toasts));
  descEl?.addEventListener('click', () => openIdentityEdit('description', meta.description ?? '', descEl, toasts));
  installRowKeydownActivation(identity, '[data-edit]');

  // (The old quick text-links — new element / open writing / import — were
  // removed: the room nav + onboarding tiles cover every one of them.)

  // While the path is open (or closed in this mount) the count line is held back or drawn under the grid.
  if (doors === 'above') cover.appendChild(buildStatline(counts));
  appendCoverLines(cover, worldId);
  return cover;
}

/** The cover's doors: "Describe your world" and the count line. */
export type CoverDoors = 'above' | 'held' | 'below';

const DESCRIBE_PROMPT = `<p class="atlas-home-world-description atlas-home-clickable atlas-home-placeholder" data-edit="description" role="button" tabindex="0">Describe your world…</p>`;

/**
 * The cover's doors drawn under the grid, after the path closed while this Home was open: the
 * same prompt and count line, so the close moves no square above them.
 */
function buildCoverDoors(
  meta: NonNullable<ReturnType<typeof getState>['active']>['meta'],
  worldId: string,
  counts: Map<string, number>,
  toasts: ToastManager,
): HTMLElement {
  const section = document.createElement('section');
  section.className = 'atlas-home-identity atlas-home-cover-doors';
  section.setAttribute('data-role', 'cover-doors');
  if (!meta.description && !worldIsViewOnly(worldId)) {
    section.insertAdjacentHTML('beforeend', DESCRIBE_PROMPT);
    const descEl = section.querySelector<HTMLElement>('[data-edit="description"]')!;
    descEl.addEventListener('click', () => openIdentityEdit('description', meta.description ?? '', descEl, toasts));
    installRowKeydownActivation(section, '[data-edit]');
  }
  section.appendChild(buildStatline(counts));
  return section;
}

/**
 * Each separator rides at the end of the item before it, so a wrap never starts a line with one; the one
 * whose next item starts the next line is hidden, the rest shown. By visibility, so the line's layout (and
 * with it this reading) never moves.
 */
export function hideLineEndSeps(line: HTMLElement): void {
  const items = [...line.children] as HTMLElement[];
  items.forEach((item, i) => {
    const sep = item.querySelector<HTMLElement>('.atlas-home-statline-sep');
    if (!sep) return;
    const next = items[i + 1];
    const ends = !!next && next.getBoundingClientRect().top > item.getBoundingClientRect().top + 2;
    sep.style.visibility = ends ? 'hidden' : '';
  });
}

/**
 * The woven stat line (replaces the count-card grid + the meta chips).
 * ALWAYS rendered — empty at zero elements, with a reserved min-height, so
 * the first element's "1 character" doesn't shift everything below.
 */
function buildStatline(counts: Map<string, number>): HTMLElement {
  {
    const statline = document.createElement('div');
    statline.className = 'atlas-home-statline';
    // Titus's call: ordered by COUNT descending (schema order said nothing
    // about this world), ties keeping schema order; and the long tail of
    // one-of types folds into a single trailing "1 each:" segment so a rich
    // world's line leads with what the world is actually made of. The
    // grouped segment filters the sidebar to the WHOLE singleton set —
    // elementFilters is a Set, so the multi-filter comes free.
    const present = CONTENT_ELEMENT_TYPES
      .map(type => ({ type, count: counts.get(type) ?? 0 }))
      .filter(e => e.count > 0)
      .sort((a, b) => b.count - a.count);
    const singles = present.filter(e => e.count === 1);
    const grouped = singles.length >= 2;
    const listed = grouped ? present.filter(e => e.count > 1) : present;
    const filterSidebarTo = (types: ElementType[]) => {
      const ui = getState().ui;
      if (ui.sidebarMode !== 'elements') {
        patchSlice('ui', { ...ui, sidebarMode: 'elements', elementFilters: new Set(types) });
        setSidebarModePref('elements');
      } else {
        patchSlice('ui', { ...ui, elementFilters: new Set(types) });
      }
      // Where the list is a drawer it is shut, and the press would show nothing.
      if (isNarrowSidebar()) openDrawer('sidebar');
    };
    // One item per segment; every item but the last ends with its separator.
    const addItem = (seg: HTMLElement) => {
      const item = document.createElement('span');
      item.className = 'atlas-home-statline-item';
      item.appendChild(seg);
      statline.appendChild(item);
    };
    for (const { type, count } of listed) {
      const seg = document.createElement('button');
      seg.type = 'button';
      seg.className = 'atlas-home-statline-seg';
      seg.title = `Show ${typeName(type, { many: true })} in the sidebar`;
      seg.innerHTML = `<b>${count}</b> ${escapeText(typeName(type, { many: count !== 1 }))}`;
      seg.addEventListener('click', () => filterSidebarTo([type]));
      addItem(seg);
    }
    if (grouped && singles.length > 0) {
      const seg = document.createElement('button');
      seg.type = 'button';
      seg.className = 'atlas-home-statline-seg';
      seg.title = 'Show these in the sidebar';
      const names = singles.map(e => escapeText(typeName(e.type))).join(', ');
      seg.innerHTML = `<b>1</b> each: ${names}`;
      seg.addEventListener('click', () => filterSidebarTo(singles.map(e => e.type)));
      addItem(seg);
    }
    [...statline.children].slice(0, -1).forEach(item => {
      const sep = document.createElement('span');
      sep.className = 'atlas-home-statline-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '·';
      item.appendChild(sep);
    });
    // A wrap leaves a separator at a line's end: hidden whenever the item after it starts the next line,
    // read again at every size the line or any item takes (a font that lands late widens the items while
    // the line keeps its size).
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => hideLineEndSeps(statline));
      ro.observe(statline);
      for (const item of statline.children) ro.observe(item);
    }
    return statline;
  }
}

/** The cover's lines beside the counts: the parlor's room, the reading aids, what waits to be reviewed. */
function appendCoverLines(cover: HTMLElement, worldId: string): void {
  // The parlor's room: said where the counts are, one click
  // shows it in every whole view or hides it again (the list's chip is the
  // same switch, `ui.hideRoom`).
  const room = roomCount(getState().data.elements);
  if (room > 0) {
    const hidden = getState().ui.hideRoom;
    const roomLine = document.createElement('button');
    roomLine.type = 'button';
    roomLine.className = 'atlas-home-statline-seg atlas-home-room';
    roomLine.setAttribute('data-action', 'home-room');
    roomLine.setAttribute('aria-pressed', hidden ? 'true' : 'false');
    roomLine.title = hidden
      ? "Show the parlor's room (its messages, board entries, work items, specs, hearts, votes, sittings, reports and member cards) in the lists, Charts and Search"
      : "Hide the parlor's room from the lists, Charts and Search";
    roomLine.innerHTML = hidden
      ? `The parlor's room, <b>${room}</b>, is hidden · Show it`
      : `The parlor's room, <b>${room}</b>, is shown · Hide it`;
    roomLine.addEventListener('click', () => {
      const ui = getState().ui;
      patchSlice('ui', { ...ui, hideRoom: !ui.hideRoom });
    });
    cover.appendChild(roomLine);
  }
  // The reading aids: said once beside the counts (the profile's rule 2), one
  // click lists them in every whole view or leaves them out again (the list's
  // chip is the same switch).
  const aidCount = readingAids(getState().data.elements).count;
  if (aidCount > 0) {
    const hidden = aidsHidden();
    const aidsLine = document.createElement('button');
    aidsLine.type = 'button';
    aidsLine.className = 'atlas-home-statline-seg atlas-home-room';
    aidsLine.setAttribute('data-action', 'home-aids');
    aidsLine.setAttribute('aria-pressed', hidden ? 'true' : 'false');
    // Named by what this world holds (the code gate's C10): a world with only Domains has no charter to name.
    const named = aidsWord(getState().data.elements);
    aidsLine.title = hidden
      ? `Count and list the ${named} with the rest of the world, in the lists, Charts and Search`
      : `Leave the ${named} out of the counts, the lists, Charts and Search`;
    // Said by the same word as the list's chip: nobody new knows what a reading aid is.
    const what = aidCount === 1 ? `This world's ${named}` : `This world's ${named}, <b>${aidCount}</b>,`;
    aidsLine.innerHTML = hidden
      ? `${what} ${aidCount === 1 ? 'is' : 'are'} not counted or listed · Show ${aidCount === 1 ? 'it' : 'them'}`
      : `${what} ${aidCount === 1 ? 'is' : 'are'} counted and listed · Leave ${aidCount === 1 ? 'it' : 'them'} out`;
    aidsLine.addEventListener('click', () => toggleAids());
    cover.appendChild(aidsLine);
  }
  // Proposed, not yet reviewed (conv. 168): said apart from the counts, and one
  // click lists them, the keeper's way to find what waits to be settled.
  const proposed = proposedCount(currentLore());
  if (proposed > 0) {
    const line = document.createElement('button');
    line.type = 'button';
    line.className = 'atlas-home-statline-seg atlas-home-proposed';
    line.setAttribute('data-action', 'home-proposed');
    line.title = 'Elements an AI seat or a member proposed, which a keeper has not accepted yet. They are not counted as the world\'s own';
    line.innerHTML = `<b>${proposed}</b> proposed, not yet reviewed · Show them`;
    line.addEventListener('click', () => {
      // Only them: no type filter or search left over to hide one.
      patchSlice('ui', { ...getState().ui, sidebarMode: 'elements', proposedOnly: worldId, elementFilters: new Set(), search: '' });
      setSidebarModePref('elements');
    });
    cover.appendChild(line);
  }
}

/**
 * The door (the charter profile's rule 2, 1.101): the Charter (its opening),
 * the Guide (its opening), the Domains (each its sentence), from the SDK's
 * `charterOf` at the owner rung (memoised, core/charter.ts); world.json's
 * `charter` picks among marked Charters. Nothing absent draws, and no prompt
 * to add one. A keeper also reads each other marked Charter or Guide with
 * Retire it (one write: its mark to null, as ruled); everyone else the
 * leading ones only.
 */
function buildReadingAids(meta: unknown, worldId: string): { block: HTMLElement } | null {
  const elements = getState().data.elements;
  const { packet, charters, guides } = readingAids(elements);
  const charter = findCharter(elements, (meta as Record<string, unknown> | null | undefined)?.charter);
  const byId = (id: string) => elements.find(e => e.id === id);
  const guide = packet.guide ? byId(packet.guide.id) : undefined;
  if (!charter && !guide && packet.domains.length === 0) return null;
  // A link alone, or after a label: its own name, or the unnamed form in the aid's word ("The unnamed charter").
  const nameOf = (el: { name?: unknown; type?: string }, word: string) => nameOrUnnamed({ name: el.name, type: el.type ?? 'law' }, { start: true, word });
  const link = (id: string, name: string, cls: string) => `<a class="${cls}" href="${escapeText(elementHash(worldId, id))}">${escapeText(name)}</a>`;
  // A card's small label is left out when the element's own name already says it ("Start here" twice).
  const label = (words: string, name: string) =>
    name.trim().toLocaleLowerCase() === words.toLocaleLowerCase() ? '' : `<span class="atlas-home-charter-label">${words}</span>`;
  const block = document.createElement('div');
  block.className = 'atlas-home-aids';
  block.dataset.role = 'reading-aids';
  if (charter) {
    const lead = charterLead(charter);
    block.insertAdjacentHTML('beforeend', `
      <div class="atlas-home-charter" data-role="charter">
        ${label("This world's charter", nameOf(charter, 'charter'))}
        ${link(charter.id, nameOf(charter, 'charter'), 'atlas-home-charter-link')}
        ${lead ? `<p class="atlas-home-charter-lead">${escapeText(lead)}</p>` : ''}
      </div>`);
  }
  if (guide) {
    const lead = charterLead(guide);
    block.insertAdjacentHTML('beforeend', `
      <div class="atlas-home-charter atlas-home-guide" data-role="guide">
        ${label('Start here', nameOf(guide, 'guide'))}
        ${link(guide.id, nameOf(guide, 'guide'), 'atlas-home-charter-link')}
        ${lead ? `<p class="atlas-home-charter-lead">${escapeText(lead)}</p>` : ''}
      </div>`);
  }
  if (packet.domains.length > 0) {
    const rows = packet.domains.map(d =>
      `<li>${link(d.id, nameOf(d, 'domain'), 'atlas-home-charter-link')}${d.sentence ? `<span class="atlas-home-domain-line"> · ${escapeText(d.sentence)}</span>` : ''}</li>`).join('');
    block.insertAdjacentHTML('beforeend', `
      <div class="atlas-home-charter atlas-home-domains" data-role="domains">
        <span class="atlas-home-charter-label">${packet.domains.length === 1 ? 'Its domain' : 'Its domains'}</span>
        <ul class="atlas-home-domain-list">${rows}</ul>
      </div>`);
  }
  // A keeper's door names each other marked Charter or Guide with the retire (the gate's G8).
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  if (canMarkCharter(entry, meta, worldId)) {
    const others: Array<[Element, string]> = [];
    for (const id of charters) if (id !== charter?.id) { const el = byId(id); if (el) others.push([el, 'charter']); }
    for (const id of guides) if (id !== guide?.id) { const el = byId(id); if (el) others.push([el, 'guide']); }
    for (const [el, word] of others) {
      const line = document.createElement('p');
      line.className = 'atlas-home-aid-other';
      line.dataset.role = 'aid-other';
      line.innerHTML = `Another ${word} is also marked: ${link(el.id, nameOf(el, word), 'atlas-home-charter-link')} · `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'atlas-btn-link';
      btn.dataset.action = 'aid-retire';
      btn.textContent = 'Retire it';
      btn.title = `Take its mark off: it stays in the world as an ordinary ${el.type === 'law' ? 'Law' : 'Construct'}, and you can mark it again later`;
      btn.addEventListener('click', () => { void retireAid(el, btn); });
      line.appendChild(btn);
      block.appendChild(line);
    }
  }
  return { block };
}

// ---- The desk (continue + recent) ------------------------------------------

function buildDesk(elements: readonly Element[], worldId: string): HTMLElement | null {
  const content = elements.filter(el => el.type !== 'pin' && el.type !== 'marker' && el.type !== 'zone');
  const byRecency = [...content].sort(newestEditFirst);

  const desk = document.createElement('div');
  desk.className = 'atlas-home-desk';

  // Continue strip — step back into the world where you left it.
  const lastWriting = byRecency.find(el => el.type === 'narrative' && isWritingNarrative(el, worldId));
  const lastMap = byRecency.find(el => el.type === 'map');
  const lastEdited = byRecency.find(el => el !== lastWriting && el !== lastMap);
  // Verbs are plain (Titus: "Continue editing" implied a prior
  // session that may not exist — "Edit X" is always true).
  // `hash` was dropped from the row: rows now open through
  // `openElementTarget(el, worldId)`, which resolves the destination itself,
  // so a stored hash was written three times per render and read nowhere.
  const continueRows: { icon: string; verb: string; el: Element }[] = [];
  // The verb comes from `roomOf` here too, NOT from which finder matched.
  // `isWritingNarrative` tests SUPERTYPE while the knowledge/page predicates
  // test SUBTYPE, and subtype is free user text — so a narrative can be both
  // writing-shaped and subtype 'knowledge'. `roomOf` gives knowledge/page
  // precedence, so the pinned row's hardcoded "Write" could label a row that
  // opens the knowledge room.
  if (lastWriting) continueRows.push({ icon: verbIconFor(lastWriting, worldId), verb: verbFor(lastWriting, worldId), el: lastWriting });
  if (lastMap) continueRows.push({ icon: 'map', verb: 'Map', el: lastMap });
  if (lastEdited) continueRows.push({ icon: ELEMENT_ICONS[lastEdited.type] ?? 'category', verb: verbFor(lastEdited, worldId), el: lastEdited });

  // The remaining recent elements join the SAME list in the SAME row style
  // (Titus's sshot: the old element rows beside the verb rows read as
  // two competing designs under one heading). The verb comes from the room
  // the row opens — Write for tree narratives, Map for maps, Edit otherwise —
  // so every row speaks the identical language.
  const continueIds = new Set(continueRows.map(r => r.el.id));
  for (const el of byRecency.filter(e => !continueIds.has(e.id)).slice(0, 5)) {
    continueRows.push({ icon: ELEMENT_ICONS[el.type] ?? 'category', verb: verbFor(el, worldId), el });
  }

  // A row whose element was never touched since birth says Created, not Edit
  // ("it says edit when I only created" — Titus, 2026-07-19). Local creates
  // stamp created_at === local_updated_at from one instant; any edit breaks
  // the equality. Server-born elements carry the server's created_at, which
  // never equals a local stamp — they correctly stay on their room verb.
  for (const row of continueRows) {
    const rec = row.el as Record<string, unknown>;
    if (row.verb === 'Edit' && rec.created_at && rec.created_at === row.el.local_updated_at) {
      row.verb = 'Created';
    }
  }
  // Newest first, ALWAYS — the pinned Write/Map/Edit picks used to outrank a
  // brand-new element, which read as stale ordering on fresh worlds.
  continueRows.sort((a, b) => newestEditFirst(a.el, b.el));

  // The first element gets a standing highlight: with exactly one
  // content element, its row IS the tour's next step — make it unmissable.
  const firstElement = content.length === 1 ? content[0] : null;

  if (continueRows.length > 0) {
    const worldState = getState().registry.worlds.find(w => w.id === worldId)?.state;
    const section = document.createElement('section');
    section.className = 'atlas-home-continue';
    const title = document.createElement('h2');
    title.className = 'atlas-home-section-title';
    title.textContent = 'Recent';
    section.appendChild(title);
    for (const row of continueRows) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isFirst = firstElement != null && row.el.id === firstElement.id;
      btn.className = 'atlas-home-continue-row' + (isFirst ? ' atlas-home-first-element' : '');
      const name = nameOrUnnamed(row.el);
      const when = relativeTime(row.el.local_updated_at);
      btn.innerHTML = `
        <span class="material-symbols-outlined">${row.icon}</span>
        <span class="atlas-home-continue-verb">${row.verb}</span>
        <span class="atlas-home-continue-name" style="--name-room: ${Math.min(9, [...name].length)}ch">${escapeText(name)}</span>
        ${proposedRowWord(row.el)}
        ${hiddenRowWord(row.el, worldState)}
        <span class="atlas-home-continue-kind">${escapeText(typeName(row.el.type, { supertype: row.el.supertype }))}</span>
        ${isFirst ? '<span class="atlas-home-continue-time is-first-words">your first element · click here to edit</span>' : ''}
        <span class="atlas-home-continue-time">${when}</span>
      `;
      btn.addEventListener('click', () => openElementTarget(row.el, worldId));
      // Drag-onto-map: recent rows carry the same payload as sidebar
      // rows, so they drop onto any open map tab as a pin. Maps/zones are
      // excluded (not pinnable — the sidebar's rule, DESIGN_MAPS.md §1.4;
      // the drop site double-checks).
      // A view-only world places no pin, so its rows do not drag (conv. 149).
      if (row.el.type !== 'map' && row.el.type !== 'zone' && !worldIsViewOnly(worldId)) {
        btn.draggable = true;
        btn.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData('application/x-atlas-element', JSON.stringify({ id: row.el.id, type: row.el.type }));
          e.dataTransfer?.setData('text/plain', row.el.id);
          e.dataTransfer!.effectAllowed = 'copy';
          btn.classList.add('atlas-row-dragging');
        });
        btn.addEventListener('dragend', () => btn.classList.remove('atlas-row-dragging'));
      }
      section.appendChild(btn);
    }
    desk.appendChild(section);
  }

  return desk.childElementCount > 0 ? desk : null;
}

// ---- The home onboarding (the first cards; #127 the question; 1.20 cards kept, done) ----

/**
 * The demo's way out (Titus 2026-10-27, a fresh window: "i clicked in; but
 * dont see how i get out ... or how i delete the world"): one quiet line
 * under Moppetopia's name, a world of your own and where its delete lives.
 * Never in the tour's sandbox, which has no delete.
 */
function buildDemoLine(worldId: string, toasts: ToastManager): HTMLElement | null {
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  if (!entry || entry.demo || !isMoppetopiaOpen(worldId)) return null;
  const p = document.createElement('p');
  p.className = 'atlas-home-demo-line';
  p.setAttribute('data-role', 'demo-line');
  p.innerHTML = `A demo world, your own copy to change.
    <button type="button" class="atlas-btn-link" data-action="demo-start-own">Start your own world</button>
    <span aria-hidden="true">·</span>
    <button type="button" class="atlas-btn-link" role="link" data-action="demo-delete">Delete this copy</button>`;
  p.querySelector('[data-action="demo-start-own"]')!.addEventListener('click', () => {
    void import('../setup/world-doors').then(m => m.runAddWorldAction('create-local', toasts));
  });
  // Its delete lives in Settings, This world, with its confirmation: one way to delete a world.
  p.querySelector('[data-action="demo-delete"]')!.addEventListener('click', () => navigate(settingsHash(worldId, 'world')));
  return p;
}

function persistDismiss(worldId: string, cardId: string): void {
  const next = dismissTourCard(getState().registry, worldId, cardId);
  saveRegistry(next);
  patchSlice('registry', next);
}

/** The keep-safe band (contract §6.1): what `keepSafeCard` answers, with its three ways out and ×. */
export function buildKeepSafe(worldId: string, elements: Element[], toasts: ToastManager): HTMLElement | null {
  const s = getState();
  const entry = s.registry.worlds.find(w => w.id === worldId);
  // A linked world waiting on the account PIN is there as it came, and what is changed here is not: Add PIN comes first (1.170.1).
  const pinWaits = waitsOnPin(entry, s.registry);
  const card = keepSafeCard({ entry, elements, loading: !!s.data.loading, now: Date.now(), strand: keepSafeStrand(worldId), waitsOnPin: pinWaits });
  if (!card || !entry) return null;
  const line = card.reduced === 'pin'
    ? `${import.meta.env.VITE_ATLAS_SHELL ? appWords('keep.changesInside') : 'What you change here stays in this browser for now.'} ${isSeatWorld(entry) ? SEAT_SECRET_MISSING_LINE : 'Add your account PIN, and the elements you change go there too.'} A download holds everything.`
    : card.reduced === 'online'
    ? 'Its elements are there. What Atlas keeps beside them is only here: how its pages are laid out, aliases, notes, writing formatting, saved charts and images. A download holds all of it.'
    : card.reduced
    ? `Your JSON file holds this world's elements, but not its pages, aliases, notes, writing formatting, saved charts or images kept in Atlas. A download holds all of it.`
    : hasFolderMode()
      ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('keep.lossFolder') : 'If the browser clears its storage, the world goes with it. Download a copy, or move it to a folder on your drive.')
      : (import.meta.env.VITE_ATLAS_SHELL ? appWords('keep.lossFile') : 'If the browser clears its storage, the world goes with it. Download a copy you can open again anywhere.');
  const addPin = pinWaits && !isSeatWorld(entry);
  const section = document.createElement('section');
  section.className = 'atlas-home-onboarding atlas-home-keepsafe';
  section.setAttribute('data-role', 'keepsafe');
  section.innerHTML = `
    <div class="atlas-home-keepsafe-head">
      <h2 class="atlas-home-section-title">${card.reduced === 'pin' || card.reduced === 'online' ? 'This world is on onlyworlds.com' : card.reduced ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('keep.titlePart') : 'Part of this world lives only in this browser') : (import.meta.env.VITE_ATLAS_SHELL ? appWords('keep.title') : 'This world lives only in this browser')}</h2>
      <button type="button" class="atlas-icon-btn-sm" data-action="keepsafe-hide" title="Hide for a week" aria-label="Hide for a week">
        <span class="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </div>
    <p class="atlas-home-onboarding-copy"></p>
    <div class="atlas-home-keepsafe-actions">
      ${addPin ? '<button type="button" class="atlas-btn-primary" data-action="keepsafe-add-pin">Add PIN</button>' : ''}
      <button type="button" class="${addPin ? 'atlas-btn-ghost' : 'atlas-btn-primary'}" data-action="keepsafe-download">${downloadLabel(getState().active?.meta)}</button>
      ${hasFolderMode() ? '<button type="button" class="atlas-btn-ghost" data-action="keepsafe-move">Move to a folder</button>' : ''}
      ${entry.state !== 'api-linked' && !entry.copy_of && !isPartialSlice(getState().active?.meta) ? '<button type="button" class="atlas-btn-ghost" data-action="keepsafe-online">Make online</button>' : ''}
    </div>`;
  section.querySelector<HTMLElement>('.atlas-home-onboarding-copy')!.textContent = line;
  section.querySelector<HTMLButtonElement>('[data-action="keepsafe-hide"]')!.addEventListener('click', () => {
    // A gesture, never a render, sets the week (contract §6.1).
    const next = updateWorldEntry(getState().registry, worldId, { keep_nudge_snoozed_until: snoozeUntil(Date.now()) });
    saveRegistry(next);
    patchSlice('registry', next);
  });
  const download = section.querySelector<HTMLButtonElement>('[data-action="keepsafe-download"]')!;
  download.addEventListener('click', () => {
    const now = getState().registry.worlds.find(w => w.id === worldId);
    if (now) void downloadWorldFromClick(now, toasts, on => { download.disabled = on; download.textContent = on ? 'Saving…' : downloadLabel(getState().active?.meta); });
  });
  section.querySelector<HTMLButtonElement>('[data-action="keepsafe-move"]')?.addEventListener('click', async () => {
    const now = getState().registry.worlds.find(w => w.id === worldId);
    if (!now) return;
    const { MoveBrowserWorldModal } = await import('../ui/move-browser-world-modal');
    new MoveBrowserWorldModal(now, toasts).open();
  });
  section.querySelector<HTMLButtonElement>('[data-action="keepsafe-online"]')?.addEventListener('click', async () => {
    const { MakeOnlineModal } = await import('../ui/make-online-modal');
    new MakeOnlineModal(toasts).open();
  });
  section.querySelector<HTMLButtonElement>('[data-action="keepsafe-add-pin"]')?.addEventListener('click', async () => {
    const { askWorldPin } = await import('../ui/world-pin-modal');
    askWorldPin(toasts);
  });
  return section;
}

function buildTour(worldId: string, toasts: ToastManager, onHandOver: () => void): GrowBlock | null {
  // While the GUIDED tour is running, the home onboarding stays silent: two
  // onboardings talking at once (an intersection bug class). Read the
  // persisted flag directly: cheap, and no tour-engine import here.
  if (isTourFlagActive()) return null;
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  // The demo is a world to look at: its dots stay quiet (the guide, step 1 §2),
  // Moppetopia's copy as much as the tour's sandbox.
  if (!entry || entry.demo === true || isMoppetopiaOpen(worldId) || entry.tour_dismissed?.includes('home-cards')) return null;
  // The home that grows: no doors; an empty world opens on the path, the card read from the dots.
  if (!pathShowing(worldId)) return null;
  return buildGrowBlock(pathDots(worldId), worldId, toasts, () => persistDismiss(worldId, 'home-cards'), onHandOver);
}

/**
 * Open the field-edit popover anchored to the identity strip's name or
 * description element. Persists via FolderStore.writeWorldMeta + mirrors the
 * change in state.active.meta so the home re-renders with the new value.
 */
function openIdentityEdit(
  field: 'name' | 'description',
  current: string,
  anchor: HTMLElement,
  toasts: ToastManager,
): void {
  // Opened from the keyboard: after a save redraws Home, focus goes back to
  // the same door, never the page.
  const fromKeyboard = anchor.contains(document.activeElement);
  openFieldEditPopover({
    anchor,
    label: field === 'name' ? 'World name' : 'World description',
    value: current,
    widget: field === 'name' ? 'text-short' : 'text-long',
    onSave: async (next: unknown) => {
      const value = String(next ?? '').trim();
      // Refusals are PlainErrors: the popover shows them as they are, where a
      // plain Error would be worded as an unexpected problem.
      if (field === 'name' && !value) {
        throw new PlainError('A world needs a name.');
      }
      const store = getActiveStore();
      const active = getState().active;
      if (!store || !active) {
        throw new PlainError('This world is not open. Open it from the sidebar, then try again.');
      }
      await store.writeWorldMeta({ [field]: value });
      patchSlice('active', {
        ...active,
        meta: { ...active.meta, [field]: value },
      });
      // Description syncs via the world-meta step; name is deliberately
      // LOCAL-ONLY (D4 — the server world name is a separate identity, see
      // settings → World), so only description triggers a push.
      if (field === 'description') requestPushIfLinked();
      toasts.info(`World ${field} saved`);
      if (fromKeyboard) {
        requestAnimationFrame(() => {
          if (document.activeElement && document.activeElement !== document.body) return;
          const door = document.querySelector<HTMLElement>(`[data-edit="${field}"]`);
          (door?.querySelector<HTMLElement>('[role="button"]') ?? door)?.focus({ preventScroll: true });
        });
      }
    },
  });
}
