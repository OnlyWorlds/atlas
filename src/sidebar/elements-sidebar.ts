/**
 * Elements-mode sidebar body — legacy markup (.atlas-list / .atlas-row).
 *
 * Filter strip (one icon per type) + search input + create button + list.
 * Click a row → select element + navigate to its detail.
 *
 * Body-only — the parent sidebar driver owns the mode toggle and footer gear.
 * Reads element data from `state.data.elements` (primed on world activation
 * by `activateWorld`); mutations refresh that slice with a new array reference.
 */

import { isAtlasGrounded } from '../core/grounded';
import { getState, openingLine, subscribe, patchSlice } from '../core/state';
import { worldIsViewOnly } from '../core/view-only';
import { onHashChange, navigate, elementHash } from '../core/router';
import { getEditorSettings } from '../registry/registry';
import { CONTENT_ELEMENT_TYPES, type ElementType, type Element } from '../core/types';
import { ELEMENT_ICONS } from '../core/constants';
import { inText } from '../core/bidi';
import { nameOrUnnamed, typeName, typeNameStart, typeWordsKey, supertypeWord } from '../core/type-words';
import { lensKnownSet } from '../core/knowledge';
import { reservedRowHint } from '../core/taxonomy';
import { styleRowHint } from '../core/world-styles';
import { ToastManager } from '../ui/toast-manager';
import { openCreateDoor } from '../ui/create-element-door';
import { isCreatableType } from '../ui/element-create-modal';
import { isQuietRef, isTourFlagActive } from '../tour/tour-flag';
import { MUTED_TAIL_TYPES, saveMutedTypes } from '../core/type-mutes';
import { escapeText, escapeAttr, installRowKeydownActivation } from '../core/dom-utils';
import { elementMatchesQuery } from '../core/element-search';
import { roomOf } from '../core/element-room';
import { panMapTabTo } from '../tabs/right/map-tab';
import { revealPinsOnMap } from '../tabs/right/map-tab-pins';
import { hasPinOn, locateTargetFor } from './pin-locate';
import { answerHeldBatch, dismissDiskNotice, getDiskNotice, keptInOwnFileLabel, keptInOwnFileTip, notSyncedNow, onDiskNotice, pinnedShown, setDiskShowOnly } from '../core/live-folder';
import { isCoarsePointer } from '../core/pointer';
import { showRightPane } from '../layout/narrow-layout';
import { renderGate } from '../ui/render-gate';
import { holdRows } from '../ui/held-rows';
import { madeByOf, rosterHasAgent, rosterKinds, type MadeBy } from '../core/made-by';
import { aidsHidden, currentLore, isRoomElement, toggleAids } from '../core/parlor-room';
import { aidsWord, isReadingAid, readingAids } from '../core/charter';
import { isProposed, proposedCount, proposedRowWord, settledOf } from '../core/review-mark';
import { hiddenRowWord } from '../core/hidden-mark';
import { LEGACY_TOOL_NAME, playGlyph, playKindOf, toolName } from '../core/records';
import { rosterFor, rosterNow } from '../sync/world-roster';
import { savesOnline } from '../core/saves-online';
import { locationsByZone } from '../core/on-map';

/** Types shown in the filter strip — matches legacy: all 22 except pin/marker (placed via maps). */
// Pins and markers close the strip: browsable when asked for, muted
// by default (core/type-mutes.ts), always the last two slots.
const FILTER_TYPES_WITH_MAP: ElementType[] = [...CONTENT_ELEMENT_TYPES, 'map', 'zone', ...MUTED_TAIL_TYPES];

/** "a", "a and b", "a, b and c", "a, b, c and 2 more". */
function joinTypeNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  if (names.length > 4) return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The filter strip in words: "All types", "Showing characters and
 * locations". Types the user hid by right-click are named; pins and markers,
 * hidden by default, are not. Strip order. The made-by filter and the room's
 * hiding follow after a dot (#350). Pure; exported for unit tests.
 */
/**
 * The "removed on disk" pill's words. A linked world's refresh pulls only what the change feed names
 * past its cursor, so it promises nothing here: a file comes back when its element changes on
 * OnlyWorlds, or when the file is put back.
 */
export function removedOnDiskTip(names: readonly string[], linked: boolean): string {
  return `Removed from the world folder by another program: ${names.join(', ')}.`
    + (linked ? ' Only this folder lost them: they stay on your OnlyWorlds account, and Atlas does not delete them there. One comes back here when it changes on OnlyWorlds. To have them back now, put the files back in the folder.' : '');
}

export function filterSummary(
  filters: ReadonlySet<ElementType>,
  muted: ReadonlySet<ElementType>,
  madeBy: MadeBy | null = null,
  hideRoom = false,
  proposedOnly = false,
  /** The word for the reading aids left out (`aidsWord`), or false. */
  hideAids: string | false = false,
): string {
  let types: string;
  if (filters.size > 0) {
    const shown = FILTER_TYPES_WITH_MAP.filter(t => filters.has(t)).map(t => typeName(t, { many: true }));
    types = `Showing ${joinTypeNames(shown)}`;
  } else {
    const hidden = FILTER_TYPES_WITH_MAP
      .filter(t => muted.has(t) && !MUTED_TAIL_TYPES.includes(t))
      .map(t => typeName(t, { many: true }));
    types = hidden.length === 0 ? 'All types' : `All types except ${joinTypeNames(hidden)}`;
  }
  return types + (madeBy ? ` · made by ${madeBy}` : '') + (hideRoom ? ' · the room hidden' : '') + (hideAids ? ` · the ${hideAids} hidden` : '') + (proposedOnly ? ' · only proposed' : '');
}

/**
 * Single-flight lock for the right-click filter-chip refresh. Prevents
 * spam-clicks from stacking pulls and overlapping toasts (W4).
 */

/**
 * Element ids currently flashing in the sidebar (P3 / W5). A module-level
 * Set rather than DOM attributes because the element row is rebuilt on
 * every render — `pullNowAndRefresh` patches `data.elements` AFTER
 * dispatching `atlas:pulled-ids`, so an attribute set on the DOM during
 * the event would be wiped by the very next render. Storing the ids
 * out-of-DOM lets `renderElementRow` re-emit `data-flash="true"` on each
 * render until the timer clears the id.
 *
 * Set of id → cleanup timer handle.
 */
const flashingIds = new Map<string, ReturnType<typeof setTimeout>>();

/** Tour arrivals for the current step — sticky, replaced per dispatch. */
const tourFreshIds = new Set<string>();

/** All currently-mounted elements bodies (re-render hooks for the flash set). */
const mountedRerenders = new Set<() => void>();

/**
 * Public: trigger a flash for these ids. Called from the document-level
 * `atlas:pulled-ids` listener installed by every mounted body. Idempotent —
 * subsequent calls for the same id reset the timer.
 */
function triggerFlashForIds(ids: readonly string[]): void {
  if (ids.length === 0) return;
  for (const id of ids) {
    const existing = flashingIds.get(id);
    if (existing) clearTimeout(existing);
    const handle = setTimeout(() => {
      flashingIds.delete(id);
      // Re-render every mounted body to drop the data-flash attribute.
      for (const fn of mountedRerenders) fn();
    }, 1400);
    flashingIds.set(id, handle);
  }
  // Re-render now so newly-flashing rows pick up the attribute.
  for (const fn of mountedRerenders) fn();
}

export interface ElementsBodyMount {
  content: HTMLElement;
  toasts: ToastManager;
}

export function mountElementsBody(mount: ElementsBodyMount): () => void {
  const { content, toasts } = mount;
  content.innerHTML = '';

  // ----- Filter strip -----
  const strip = document.createElement('div');
  strip.className = 'atlas-filter-strip';
  content.appendChild(strip);

  // ----- Search + create row (legacy pattern: + icon inside the search row) -----
  const searchRow = document.createElement('div');
  searchRow.className = 'atlas-search-row';
  const searchInput = document.createElement('input');
  searchInput.className = 'atlas-input';
  searchInput.type = 'text';
  searchInput.placeholder = 'Search elements…';
  // A name that stays once someone types (a placeholder is only a name while the box is empty).
  searchInput.setAttribute('aria-label', 'Search elements');
  searchInput.setAttribute('data-role', 'elements-search');
  searchInput.style.flex = '1 1 auto';
  searchRow.appendChild(searchInput);

  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.className = 'atlas-create-btn';
  createBtn.setAttribute('data-action', 'create-element');
  // Its word on screen, and a name that says which kind it makes (a creator's walk found an unlabelled +,
  // with the list's one filter silently choosing the kind): `nameCreate` keeps both true as the filter moves.
  createBtn.innerHTML = '<span class="material-symbols-outlined">add</span><span class="atlas-create-word">New</span>';
  // The one type the list's filter shows, when New element can make it (a Pin, Marker or Zone it
  // cannot: then the + is New element and the dialog opens on its own default).
  const filterKind = (): ElementType | null => {
    const filters = getState().ui.elementFilters;
    const one = filters?.size === 1 ? [...filters][0] : null;
    return one && isCreatableType(one) ? one : null;
  };
  const nameCreate = (): void => {
    const one = filterKind();
    const said = one ? `New ${typeName(one)}` : 'New element';
    createBtn.setAttribute('aria-label', said);
    createBtn.title = said;
  };
  nameCreate();
  // Whatever's typed in the search field rides into the create modal as the
  // name: searched-for-it-and-it's-missing flows straight into
  // making it, and the empty-world "Create an element…" placeholder keeps
  // its promise.
  // The tour's scripting lives in the shared door, not here: this
  // handler used to carry the only tour branch in the app while Ctrl+E and the
  // Charts room opened a free modal beside it.
  createBtn.addEventListener('click', () => { openNormalCreate(); });

  function openNormalCreate(): void {
    openCreateDoor(toasts, {
      initialName: searchInput.value.trim() || undefined,
      // A single active type filter carries into the modal as the preselected
      // category (Titus) — filtering to characters then hitting + means
      // "another character" far more often than not.
      initialType: filterKind() ?? undefined,
      // ...and the dialog says so, until another kind is picked.
      typeFromFilter: filterKind() !== null,
      // The search text became the element's name — clear the filter so the
      // new element isn't the only visible row (Titus).
      afterCreate: () => {
        searchInput.value = '';
        patchSlice('ui', { ...getState().ui, search: '' });
      },
    });
  }
  searchRow.appendChild(createBtn);
  // While the box is named Create an element (an empty world), Enter keeps that promise: it opens
  // New element with what was typed, as the + does. A search box keeps Enter for nothing.
  let boxCreates = false;
  searchInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !boxCreates) return;
    e.preventDefault();
    openNormalCreate();
  });

  content.appendChild(searchRow);

  // ----- What the strip is showing, in words -----
  // The strip is 22 glyphs and no words; this line says what they select.
  // Under the search row, not under the strip: the strip band's height is
  // matched by the writing sidebar so the two search rows line up.
  const filterSummaryLine = document.createElement('div');
  filterSummaryLine.className = 'atlas-row-meta atlas-filter-summary';
  filterSummaryLine.setAttribute('data-role', 'filter-summary');
  filterSummaryLine.setAttribute('aria-live', 'polite');
  content.appendChild(filterSummaryLine);

  searchInput.addEventListener('input', () => {
    patchSlice('ui', { ...getState().ui, search: searchInput.value });
  });

  // ----- Taxonomy sub-filter row (D9b lever 3) -----
  // Progressive disclosure: when the filter strip narrows to exactly ONE type,
  // a second small chip row appears with that type's distinct supertypes
  // (derived live from the loaded elements — never tracked). Picking one
  // narrows the list and reveals its subtypes as a second chip tier. State is
  // sidebar-local and resets whenever the single-type condition breaks.
  const subFilterRow = document.createElement('div');
  subFilterRow.className = 'atlas-subfilter-row';
  subFilterRow.hidden = true;
  content.appendChild(subFilterRow);
  let subFilterType: ElementType | null = null;   // which type the row is showing
  let superFilter: string | null = null;          // selected supertype (trimmed)
  let subtypeFilter: string | null = null;        // selected subtype (trimmed)

  function taxonomyValues(elements: readonly Element[], type: ElementType, field: 'supertype' | 'subtype', withinSupertype: string | null): string[] {
    const counts = new Map<string, number>();
    for (const el of elements) {
      if (el.type !== type) continue;
      if (withinSupertype && String((el as Record<string, unknown>).supertype ?? '').trim() !== withinSupertype) continue;
      const v = (el as Record<string, unknown>)[field];
      if (typeof v !== 'string') continue;
      const t = v.trim();
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.keys()]
      .sort((a, b) => (counts.get(b)! - counts.get(a)!) || a.localeCompare(b));
  }

  function renderSubFilters(): void {
    const state = getState();
    const filters = state.ui.elementFilters;
    const single = filters.size === 1 ? [...filters][0] : null;
    if (!single) {
      subFilterRow.hidden = true;
      subFilterType = null; superFilter = null; subtypeFilter = null;
      return;
    }
    if (subFilterType !== single) {
      subFilterType = single; superFilter = null; subtypeFilter = null;
    }
    const supers = taxonomyValues(currentLore(), single, 'supertype', null);
    // A selected value that no longer exists in the world (last holder edited
    // away) would leave a filter active with no chip to click off — auto-clear
    // instead of stranding the user on an empty list.
    if (superFilter && !supers.includes(superFilter)) {
      superFilter = null;
      subtypeFilter = null;
    }
    if (superFilter && subtypeFilter
      && !taxonomyValues(currentLore(), single, 'subtype', superFilter).includes(subtypeFilter)) {
      subtypeFilter = null;
    }
    if (supers.length === 0) {
      subFilterRow.hidden = true;
      return;
    }
    subFilterRow.hidden = false;
    subFilterRow.innerHTML = '';
    for (const v of supers.slice(0, 12)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'atlas-subfilter-chip' + (superFilter === v ? ' active' : '');
      // The world's word for the supertype when it has one, as its rows print it; the value stays the filter.
      chip.textContent = supertypeWord(single, v) ?? v;
      chip.title = `Show only ${single}s with supertype "${v}"`;
      chip.addEventListener('click', () => {
        superFilter = superFilter === v ? null : v;
        subtypeFilter = null;
        render();
      });
      subFilterRow.appendChild(chip);
    }
    // Second tier: subtypes within the chosen supertype.
    if (superFilter) {
      for (const v of taxonomyValues(currentLore(), single, 'subtype', superFilter).slice(0, 12)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'atlas-subfilter-chip sub' + (subtypeFilter === v ? ' active' : '');
        chip.textContent = `· ${v}`;
        chip.title = `Narrow to subtype "${v}"`;
        chip.addEventListener('click', () => {
          subtypeFilter = subtypeFilter === v ? null : v;
          render();
        });
        subFilterRow.appendChild(chip);
      }
    }
  }

  // ----- Who made it, and the parlor's room (#350) -----
  // "Made by" people or agents, read from keel's created_by with the roster's
  // kind (core/made-by.ts): only in a synced world where an agent seat made
  // something, since otherwise there is nothing to tell apart. "Hide the room" only
  // when the world holds the parlor's room elements (core/parlor-room.ts). The
  // filters live in ui state, per world; one that no longer applies (the
  // roster gone, the room's last line deleted) counts as off, never strands.
  const originRow = document.createElement('div');
  originRow.className = 'atlas-subfilter-row atlas-origin-row';
  originRow.dataset.role = 'origin-filters';
  originRow.hidden = true;
  content.insertBefore(originRow, subFilterRow);
  const originGate = renderGate();
  let rosterAsked: string | null = null;
  let proposedMemo: { from: readonly Element[] | null; n: number } = { from: null, n: 0 };
  let originMemo: { elements: readonly Element[]; roster: unknown; kinds: ReturnType<typeof rosterKinds>; counts: Record<MadeBy, number>; room: number; aids: number; proposed: number } | null = null;

  interface Origin { kinds: ReturnType<typeof rosterKinds>; madeBy: MadeBy | null; hideRoom: boolean; aids: number; hideAids: boolean; showMadeBy: boolean; room: number; counts: Record<MadeBy, number>; proposed: number; proposedOnly: boolean }

  /** What the row offers and which of its filters apply now, for the list and the summary. */
  function readOrigin(): Origin {
    const state = getState();
    const entry = state.registry.worlds.find(w => w.id === state.active?.worldId);
    // A synced world only, as the agent mark (a folder opened as it is can carry another time's fields).
    const linked = entry?.state === 'api-linked';
    const roster = linked && entry ? rosterNow(entry) : null;
    if (linked && entry && !roster && rosterAsked !== entry.id) {
      // The roster is module state and repaints nothing: ask once per world, then draw.
      rosterAsked = entry.id;
      void rosterFor(entry).then(rows => { if (rows) render(); else rosterAsked = null; });
    }
    const hasAgent = rosterHasAgent(roster);
    const elements = state.data.elements;
    // One pass per new elements array or roster; `kinds` keeps its identity
    // between them, since the list memo compares it by reference.
    if (!originMemo || originMemo.elements !== elements || originMemo.roster !== roster) {
      const kinds = originMemo?.roster === roster ? originMemo.kinds : rosterKinds(roster);
      const counts: Record<MadeBy, number> = { people: 0, agents: 0 };
      let room = 0;
      for (const el of elements) {
        if (isRoomElement(el)) room++;
        if (!hasAgent) continue;
        const by = madeByOf(el, kinds);
        if (by) counts[by]++;
      }
      originMemo = { elements, roster, kinds, counts, room, aids: readingAids(elements).count, proposed: 0 };
    }
    // Offered only when an agent made something: a roster whose agent seats made nothing,
    // or were removed before they did (W11), has nothing to tell apart.
    const showMadeBy = hasAgent && originMemo.counts.agents > 0;
    // Proposed counts what the list can show (the lore, as Home does).
    const lore = currentLore();
    if (proposedMemo.from !== lore) proposedMemo = { from: lore, n: proposedCount(lore) };
    originMemo.proposed = proposedMemo.n;
    return {
      kinds: originMemo.kinds,
      madeBy: showMadeBy ? state.ui.madeBy : null,
      hideRoom: originMemo.room > 0 && state.ui.hideRoom,
      aids: originMemo.aids,
      hideAids: originMemo.aids > 0 && aidsHidden(),
      showMadeBy,
      room: originMemo.room,
      counts: originMemo.counts,
      proposed: originMemo.proposed,
      proposedOnly: originMemo.proposed > 0 && state.ui.proposedOnly !== null && state.ui.proposedOnly === state.active?.worldId,
    };
  }

  function renderOrigin(o: Origin): void {
    const show = o.showMadeBy || o.room > 0 || o.aids > 0 || o.proposed > 0;
    originRow.hidden = !show;
    // Rebuilt only when it would come out different (conv. 146: a rebuild between a press and its release loses the click).
    if (!originGate.changed([JSON.stringify([show, o.showMadeBy, o.madeBy, o.counts, o.room, o.hideRoom, o.aids, o.hideAids, o.proposed, o.proposedOnly])])) return;
    originRow.replaceChildren();
    if (!show) return;
    const chip = (label: string, title: string, on: boolean, action: string, click: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'atlas-subfilter-chip' + (on ? ' active' : '');
      b.textContent = label;
      b.title = title;
      b.dataset.action = action;
      b.setAttribute('aria-pressed', String(on));
      b.addEventListener('click', click);
      return b;
    };
    const setMadeBy = (v: MadeBy) => {
      const ui = getState().ui;
      patchSlice('ui', { ...ui, madeBy: ui.madeBy === v ? null : v });
    };
    if (o.showMadeBy) {
      const label = document.createElement('span');
      label.className = 'atlas-origin-label';
      label.textContent = 'Made by';
      originRow.appendChild(label);
      originRow.appendChild(chip(`People ${o.counts.people}`,
        'Show what a person made first: the owner, a member or a player',
        o.madeBy === 'people', 'made-by-people', () => setMadeBy('people')));
      originRow.appendChild(chip(`Agents ${o.counts.agents}`,
        'Show what an AI agent\'s seat made first. Who changed an element last is on its page',
        o.madeBy === 'agents', 'made-by-agents', () => setMadeBy('agents')));
    }
    if (o.room > 0) {
      originRow.appendChild(chip('Hide the room',
        'Hide the parlor\'s room: its messages, board entries, work items, specs, hearts, votes, sittings, reports and member cards',
        o.hideRoom, 'hide-room', () => {
          const ui = getState().ui;
          patchSlice('ui', { ...ui, hideRoom: !ui.hideRoom });
        }));
    }
    if (o.aids > 0) {
      // The reading aids (the charter profile): Home shows them first; the lists leave them out unless asked.
      originRow.appendChild(chip(`Hide the ${aidsWord(getState().data.elements)}`,
        'Hide this world\'s charter, guide and domains from the lists, Charts and Search. Home shows them first either way',
        o.hideAids, 'hide-aids', () => toggleAids()));
    }
    if (o.proposed > 0) {
      // Proposed, not yet reviewed (conv. 168): the keeper's way to find what waits.
      originRow.appendChild(chip(`Proposed ${o.proposed}`,
        'Show only what an AI seat or a member proposed and a keeper has not accepted yet',
        o.proposedOnly, 'proposed-only', () => {
          const ui = getState().ui;
          patchSlice('ui', { ...ui, proposedOnly: o.proposedOnly ? null : getState().active?.worldId ?? null });
        }));
    }
  }

  // ----- Knowledge lens banner (hidden unless ui.knowledgeLens is set) -----
  // Explains why the list is dimmed + offers the exit. The lens persists
  // across rooms, so this is the always-visible affordance (the toggle that
  // set it lives in the known-view, which the user may have left).
  const lensBanner = document.createElement('div');
  lensBanner.className = 'atlas-lens-banner';
  lensBanner.setAttribute('data-active', 'false');
  const lensLabel = document.createElement('span');
  lensLabel.className = 'atlas-lens-banner-label';
  const lensOff = document.createElement('button');
  lensOff.type = 'button';
  lensOff.className = 'atlas-lens-banner-off';
  lensOff.title = 'Turn the knowledge lens off';
  lensOff.innerHTML = '<span class="material-symbols-outlined">close</span>';
  lensOff.addEventListener('click', () => {
    patchSlice('ui', { ...getState().ui, knowledgeLens: null });
  });
  lensBanner.innerHTML = '<span class="material-symbols-outlined atlas-lens-banner-icon">visibility</span>';
  lensBanner.appendChild(lensLabel);
  lensBanner.appendChild(lensOff);
  content.appendChild(lensBanner);

  // ----- The live folder's notice: what another tool changed on disk -----
  // One line: "N changed on disk · show", plus what will not sync and what
  // cannot be read; a second line when a big batch holds sync for an answer.
  const diskBar = document.createElement('div');
  diskBar.className = 'atlas-disk-notice';
  diskBar.setAttribute('data-active', 'false');
  diskBar.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-disk-action]');
    if (!btn) return;
    const action = btn.dataset.diskAction;
    if (action === 'show') setDiskShowOnly(!getDiskNotice()?.showOnly);
    else if (action === 'dismiss') dismissDiskNotice();
    else if (action === 'upload') void answerHeldBatch(true);
    else if (action === 'offline') void answerHeldBatch(false);
  });
  content.appendChild(diskBar);
  let lastDiskBar = '';
  function renderDiskBar(): void {
    const n = getDiskNotice();
    const pinned = n ? pinnedShown(n, getState().data.elements) : [];
    const active = !!n && (n.marked.size > 0 || n.unreadable.length > 0 || pinned.length > 0 || n.removed.length > 0 || !!n.held);
    const parts: string[] = [];
    if (n && n.marked.size > 0) {
      parts.push(`<span class="atlas-disk-notice-count">${n.marked.size} changed on disk</span>`);
      const notSynced = notSyncedNow(n, getState().data.elements);
      if (notSynced > 0) {
        parts.push(`<span class="atlas-disk-notice-warn" title="Changed outside Atlas without a new edit time, so they do not upload. Change them in Atlas to upload them.">${notSynced} not synced</span>`);
      }
      parts.push(`<button type="button" class="atlas-disk-notice-btn" data-disk-action="show">${n.showOnly ? 'Show all' : 'Show'}</button>`);
    }
    if (n && n.removed.length > 0) {
      // Only a world that saves to OnlyWorlds has the removed elements there (1.125.0: not one waiting on the account PIN).
      const reg = getState().registry;
      const linked = savesOnline(reg.worlds.find(w => w.id === n.worldId), reg);
      const tip = removedOnDiskTip(n.removed, linked);
      parts.push(`<span class="atlas-disk-notice-warn" title="${escapeAttr(tip)}">${n.removed.length} removed on disk</span>`);
    }
    if (n && n.unreadable.length > 0) {
      const tip = `Atlas cannot read these files as elements and leaves them as they are; an element it was already showing keeps its last good copy: ${n.unreadable.join(', ')}`;
      parts.push(`<span class="atlas-disk-notice-warn" title="${escapeAttr(tip)}">${n.unreadable.length} cannot be read</span>`);
    }
    // Read and shown, so a part of their own, not counted in "cannot be read" (conv. 201).
    if (pinned.length > 0) {
      parts.push(`<span class="atlas-disk-notice-warn" title="${escapeAttr(keptInOwnFileTip(pinned))}">${escapeAttr(keptInOwnFileLabel(pinned.length))}</span>`);
    }
    const held = n?.held
      ? `<div class="atlas-disk-notice-held">Sync is waiting: ${n.held.count} elements changed on disk. `
        + `<button type="button" class="atlas-disk-notice-btn" data-disk-action="upload">Upload them</button> `
        + `<button type="button" class="atlas-disk-notice-btn" data-disk-action="offline">Pause sync</button></div>`
      : '';
    const html = !active ? '' : `<div class="atlas-disk-notice-line">`
      + `<span class="material-symbols-outlined atlas-disk-notice-icon">folder_open</span>`
      + parts.join('<span class="atlas-disk-notice-sep">·</span>')
      + (parts.length > 0 ? `<button type="button" class="atlas-disk-notice-off" data-disk-action="dismiss" title="Mark all seen"><span class="material-symbols-outlined">close</span></button>` : '')
      + `</div>${held}`;
    if (html === lastDiskBar) return;
    lastDiskBar = html;
    diskBar.setAttribute('data-active', active ? 'true' : 'false');
    diskBar.innerHTML = html;
  }

  // ----- List body -----
  const listEl = document.createElement('div');
  listEl.className = 'atlas-list';
  content.appendChild(listEl);

  installRowKeydownActivation(listEl);
  listEl.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-element-id]');
    if (!row) return;
    const id = row.getAttribute('data-element-id')!;
    const worldId = getState().active?.worldId;
    if (!worldId) return;
    // The on-map badge (the `place` glyph) is a LOCATE control (Titus's
    // launch note): click it to pan the open map to this element's pin, or a
    // zone's marker centroid, instead of routing to the element's room. The
    // badge only renders for active-map presence, so a target exists by
    // construction; if we somehow can't resolve one we fall through to the
    // normal open.
    if ((e.target as HTMLElement).closest('.atlas-elements-row-onmap-badge')
        && locateOnActiveMap(id)) {
      return;
    }
    // Route to the room the element LIVES in, the same answer the
    // palette and the home desk give. This list is the palette's OWN handoff
    // target — "see all →" hands its query straight here, and the two already
    // share their match language deliberately (see the filter above). Leaving
    // this as a bare `elementHash` meant one query, one surface, two
    // destinations: Enter in the palette opened the map/page/chapter, while
    // clicking the identical row here opened the field editor. When surface A
    // hands work to surface B, B has to keep A's promise.
    const clicked = getState().data.elements.find(x => x.id === id);
    const room = clicked ? roomOf(clicked, worldId) : { hash: '', label: '' };
    // MAPS ARE DELIBERATELY EXCLUDED HERE, and it is not an oversight.
    //
    // A map is the one type with BOTH a canvas (a right-pane tab) and an
    // editable record. This list is the browse-and-EDIT surface: clicking a map
    // here is how you reach its element page to set the name, the parent, or
    // the Image URL — and that last one is the real user path the
    // sketch-rescale hook hangs off (attaching art to a blank canvas rescales
    // its pins and zone markers). Routing map rows to the canvas instead took
    // that path away, which an existing spec caught immediately.
    //
    // The narratives have no such split — the knowledge / share / writing room
    // IS their editor, so sending them there loses nothing and is the whole
    // point of the fix.
    if (!clicked || room.label === '' || room.label === 'map') {
      patchSlice('ui', { ...getState().ui, selectedElementId: id });
      navigate(elementHash(worldId, id));
      return;
    }
    navigate(room.hash);
    // Sidebar-click no longer auto-opens an associated map (DESIGN_MAPS.md
    // §3.6, revised). Auto-open from pin-click stays; the top-bar
    // affordances from MW will be the explicit path from element detail.
    // Convention #32: deselection happens via Esc, NOT via re-click of the
    // selected row. Re-click would conflict with common test/UX patterns
    // (re-clicking a row to refresh focus). Esc is the canonical exit.
  });

  // Drag-onto-map: rows are draggable; payload is {id, type}. Map tabs accept
  // the drop and create a pin at the drop coords (DESIGN_MAPS.md §8 — was
  // deferred from legacy as "drag-from-list deferred"; now landed). Pin/
  // marker/zone/map are pre-filtered from the list, so every draggable row
  // is a valid pin target.
  listEl.addEventListener('dragstart', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-element-id]');
    if (!row) return;
    const id = row.getAttribute('data-element-id');
    const type = row.getAttribute('data-element-type');
    if (!id || !type) return;
    // Type guard: maps and zones aren't pinnable. Map per §1.4; zones
    // because they're marker-constructed not pinned. Both render in the
    // sidebar list (zones for browsing, maps for selection) but neither
    // can become a pin target.
    // Nor does anything become a pin on a view-only world (conv. 149).
    if (type === 'map' || type === 'zone' || worldIsViewOnly()) {
      e.preventDefault();
      return;
    }
    const payload = JSON.stringify({ id, type });
    // Custom MIME so map-tab's drop handler can identify it cleanly without
    // colliding with file drops or generic text drops.
    e.dataTransfer?.setData('application/x-atlas-element', payload);
    e.dataTransfer?.setData('text/plain', id);
    e.dataTransfer!.effectAllowed = 'copy';
    row.classList.add('atlas-row-dragging');
  });
  listEl.addEventListener('dragend', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-element-id]');
    row?.classList.remove('atlas-row-dragging');
  });

  // The strip's "Hide types" mode on a touch screen (#301), for this sidebar's life.
  let hidingTypes = false;
  const filterGate = renderGate();

  function renderFilters(): void {
    const state = getState();
    // The type badges count the lore (conv. 161): a hidden room adds nothing to them,
    // and a proposed element is not yet the world's own (conv. 168; its chip says how many).
    const elements = settledOf(currentLore());
    const filters = state.ui.elementFilters;
    const muted = state.ui.mutedTypes;
    const countByType = new Map<ElementType, number>();
    for (const el of elements) countByType.set(el.type, (countByType.get(el.type) ?? 0) + 1);

    const origin = readOrigin();
    filterSummaryLine.textContent = filterSummary(filters, muted, origin.madeBy, origin.hideRoom, origin.proposedOnly, origin.hideAids && aidsWord(getState().data.elements));
    nameCreate();
    // During the tour the strip shows only types the world actually holds —
    // it GROWS as the world does, matching the reveal grammar (precision
    // audit #1, Titus-blessed 2026-07-20). Outside the tour: all types.
    const touring = isTourFlagActive();
    // Names on the strip (#24, Titus 2026-10-11): a setting, icons only by default; the
    // tour keeps its own icon strip whatever the setting says.
    const names = touring ? 'icons' : getEditorSettings(state.registry).type_strip_names;
    // Rebuilt only when it would come out different (conv. 146): a
    // rebuild between a press and its release loses the click. The handlers
    // capture only their type and read the rest at the click.
    if (!filterGate.changed([JSON.stringify([names, touring, isCoarsePointer(), hidingTypes, typeWordsKey(),
      [...filters].sort(), [...muted].sort(), [...countByType].sort()])])) return;
    strip.innerHTML = '';
    strip.dataset.names = names;
    const named = (type: ElementType): boolean =>
      names === 'all' || (names === 'held' && (countByType.get(type) ?? 0) > 0);
    // C: the named types first, in strip order, then a break, then the rest as icons.
    const order = names === 'held'
      ? [...FILTER_TYPES_WITH_MAP.filter(named), ...FILTER_TYPES_WITH_MAP.filter(t => !named(t))]
      : FILTER_TYPES_WITH_MAP;
    const firstIconOnly = names === 'held' ? order.find(t => !named(t)) : undefined;
    order.forEach(type => {
      if (touring && !(countByType.get(type) ?? 0)) return;
      if (type === firstIconOnly && order.some(named)) {
        const brk = document.createElement('span');
        brk.className = 'atlas-filter-break';
        brk.setAttribute('aria-hidden', 'true');
        strip.appendChild(brk);
      }
      const btn = document.createElement('button');
      const isMuted = muted.has(type) && !filters.has(type);
      btn.className = 'atlas-filter-btn' + (filters.has(type) ? ' active' : '') + (isMuted ? ' muted' : '') + (named(type) ? ' named' : '');
      // Instant CSS tooltip (Titus: the category label should appear
      // the moment you hover) — data-tip drives a ::after pseudo; no native
      // title (its OS delay is the complaint, and doubling would ghost). A
      // named chip already says its name, so only the muted hint stays.
      if (isMuted) btn.dataset.tip = `${typeName(type, { many: true })} (hidden when showing all; right-click to show)`;
      else if (!named(type)) btn.dataset.tip = typeName(type, { many: true });
      // ...and the SAME text as the accessible name. `data-tip` is invisible to
      // assistive tech, so with the icon ligature correctly hidden these
      // buttons would otherwise have no accessible name at all — my own
      // icon-a11y sweep created that gap and its audit caught it. A visual
      // tooltip is not a label.
      btn.setAttribute('aria-label', typeName(type, { many: true }));
      // The selected state, for assistive tech as for the eye.
      btn.setAttribute('aria-pressed', filters.has(type) ? 'true' : 'false');
      btn.setAttribute('data-filter-type', type);

      const icon = document.createElement('span');
      icon.className = 'material-symbols-outlined';
      icon.textContent = ELEMENT_ICONS[type];
      btn.appendChild(icon);

      if (named(type)) {
        const name = document.createElement('span');
        name.className = 'atlas-filter-name';
        name.setAttribute('aria-hidden', 'true'); // the button's aria-label already says it
        name.textContent = typeNameStart(type, { many: true });
        btn.appendChild(name);
      }

      const count = countByType.get(type) ?? 0;
      if (count > 0) {
        const badge = document.createElement('span');
        badge.className = 'atlas-filter-count';
        badge.textContent = count > 99 ? '99+' : String(count);
        btn.appendChild(badge);
      }

      btn.addEventListener('click', () => {
        // Hiding types on a touch screen (#301): a tap mutes, as a right-click does.
        if (hidingTypes) { toggleMuted(type); return; }
        const curr = getState().ui.elementFilters;
        const next = new Set(curr);
        if (next.has(type)) next.delete(type); else next.add(type);
        patchSlice('ui', { ...getState().ui, elementFilters: next });
      });

      // Right-click → MUTE: the type drops out of "show all" and
      // greys, one right-click brings it back. This replaced the per-type
      // "refresh from API" intent (a global pull dressed as a type action;
      // the sync pill's pull-now is the honest home for it).
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        toggleMuted(type);
      });

      strip.appendChild(btn);
    });

    // A touch screen has no right-click (#301): the strip ends with "Hide
    // types", and while it is on a tap mutes or brings back a type. Not
    // during the tour, which owns the strip.
    if (isCoarsePointer() && !touring) {
      const hide = document.createElement('button');
      hide.type = 'button';
      hide.className = 'atlas-filter-btn atlas-filter-hide-types named' + (hidingTypes ? ' active' : '');
      hide.dataset.action = 'hide-types';
      hide.setAttribute('aria-pressed', String(hidingTypes));
      const icon = document.createElement('span');
      icon.className = 'material-symbols-outlined';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = hidingTypes ? 'check' : 'visibility_off';
      const label = document.createElement('span');
      label.className = 'atlas-filter-name';
      label.textContent = hidingTypes ? 'Done' : 'Hide types';
      hide.append(icon, label);
      hide.addEventListener('click', () => { hidingTypes = !hidingTypes; renderFilters(); });
      strip.appendChild(hide);
      strip.classList.toggle('is-hiding-types', hidingTypes);
    } else {
      strip.classList.remove('is-hiding-types');
    }
  }

  /** Mute or bring back a type: it drops out of "show all"; muting a type that was filtered on drops that filter. */
  function toggleMuted(type: ElementType): void {
    const ui = getState().ui;
    const nextMuted = new Set(ui.mutedTypes);
    const nextFilters = new Set(ui.elementFilters);
    if (nextMuted.has(type)) nextMuted.delete(type);
    else { nextMuted.add(type); nextFilters.delete(type); }
    const worldId = getState().active?.worldId;
    if (worldId) saveMutedTypes(worldId, nextMuted);
    patchSlice('ui', { ...ui, mutedTypes: nextMuted, elementFilters: nextFilters });
  }

  // THE LIST MEMO. `render` runs on EVERY state notify and every hash
  // change, and the list is one innerHTML over every unmuted element: on
  // Sikelia (12,306 elements) that is 7,752 rows, 3 MB of markup and ~180 ms
  // of layout in Chromium, paid for sync ticks, toasts and each half of a row
  // click. The rows depend only on the inputs below; when none moved, the
  // list is left alone, and when only the selection moved, two classes move.
  // Anything new a row reads must join `listInputs` or it will not repaint.
  let lastList: Record<string, unknown> | null = null;
  let lastSelectedId: string | null = null;
  /** Only two classes move with the selection, so a held list says it too. */
  function markSelected(id: string | null): void {
    if (id === lastSelectedId) return;
    listEl.querySelector('.atlas-row.selected')?.classList.remove('selected');
    if (id) listEl.querySelector(`.atlas-row[data-element-id="${CSS.escape(id)}"]`)?.classList.add('selected');
    lastSelectedId = id;
  }
  // Nothing here is rebuilt under a press or a drag that began on it (conv. 146); another world's list is.
  const rows = holdRows(content, () => render());
  let drawnWorld: string | null = null;
  const sameInputs = (a: Record<string, unknown>, b: Record<string, unknown>): boolean =>
    Object.keys(a).every(k => a[k] === b[k]);

  function render(): void {
    const state = getState();

    if (!state.active) {
      lastList = null;
      drawnWorld = null;
      strip.innerHTML = '';
      filterGate.reset();
      subFilterRow.hidden = true;
      subFilterType = null; superFilter = null; subtypeFilter = null;
      originRow.hidden = true;
      originGate.reset();
      lensBanner.setAttribute('data-active', 'false');
      // Empty-state copy depends on what action the user can actually take.
      // (The sidebar's old "pick one from Worlds tab"
      // message lied when there were no worlds because no atlas root existed.)
      // Pre-setup the panes stay silent — the middle pane is the only voice
      // on first launch. With a root, the copy names the real action.
      let msg: string;
      if (!isAtlasGrounded(state)) {
        msg = '';
      } else if (state.registry.worlds.length === 0) {
        msg = 'No worlds yet. Create one from the Worlds tab.';
      } else {
        msg = 'No world open. Pick one from the Worlds tab.';
      }
      listEl.innerHTML = msg ? `<div class="atlas-pane-empty">${msg}</div>` : '';
      return;
    }

    if (drawnWorld === state.active.worldId && rows.held()) {
      markSelected(state.ui.selectedElementId);
      return;
    }
    drawnWorld = state.active.worldId;

    renderFilters();
    renderSubFilters();
    const origin = readOrigin();
    renderOrigin(origin);

    if (searchInput.value !== state.ui.search) searchInput.value = state.ui.search;

    const elements = state.data.elements;
    const filters = state.ui.elementFilters;
    const query = state.ui.search.trim().toLowerCase();
    const selectedId = state.ui.selectedElementId;

    // Empty world: the search field invites creating instead (typed text
    // rides into the modal as the name), and the + button pulses a few beats
    // to spotlight where creation lives.
    // A view-only world creates nothing: no +, no invitation (conv. 149).
    const viewOnly = worldIsViewOnly();
    const worldEmpty = elements.length === 0 && !state.data.loading && !viewOnly;
    searchInput.placeholder = worldEmpty ? 'Create an element…' : 'Search elements…';
    searchInput.setAttribute('aria-label', worldEmpty ? 'Create an element' : 'Search elements');
    boxCreates = worldEmpty;
    createBtn.hidden = viewOnly;
    createBtn.classList.toggle('atlas-create-pulse', worldEmpty);

    // Knowledge lens: rows OUTSIDE the knower's known set dim. The banner
    // names the knower + offers the exit ×.
    const lens = state.ui.knowledgeLens;
    const knower = lens ? elements.find(e => e.id === lens.knowerId) : undefined;
    const knownSet = lens && knower ? lensKnownSet(lens.knowerId, elements) : null;
    lensBanner.setAttribute('data-active', knownSet ? 'true' : 'false');
    if (knownSet) lensLabel.textContent = `World as ${inText(nameOrUnnamed(knower!))} knows it`;

    // Pins + markers are map artifacts, created from map interactions and
    // reached through their map; they used to be excluded from this list
    // outright. Now they are MUTED by default instead (hidden when
    // showing all, listed when filtered to), and any type can be muted the
    // same way: a world with 3,143 markers wants to read as 257 places.
    const muted = state.ui.mutedTypes;
    const activeMapId = (() => {
      const active = state.ui.rightTabs[state.ui.rightActiveIndex];
      return active && active.kind === 'map' ? active.mapId : null;
    })();
    renderDiskBar();
    const disk = getDiskNotice();
    const diskMarked = disk?.marked ?? new Set<string>();
    const diskOnly = !!disk?.showOnly && diskMarked.size > 0;
    const listInputs: Record<string, unknown> = {
      elements,
      disk: [...diskMarked].join(','),
      diskOnly,
      rules: state.styles.rules,
      filters: [...filters].sort().join(','),
      muted: [...muted].sort().join(','),
      query,
      superFilter,
      subtypeFilter,
      madeBy: origin.madeBy,
      kinds: origin.madeBy ? origin.kinds : null,
      hideRoom: origin.hideRoom,
      hideAids: origin.hideAids,
      proposedOnly: origin.proposedOnly,
      lens: lens?.knowerId ?? null,
      activeMapId,
      flashing: [...flashingIds.keys()].join(','),
      tourFresh: isTourFlagActive() ? [...tourFreshIds].join(',') : '',
      loading: state.data.loading,
      progress: state.data.loadingProgress?.done ?? null,
      words: typeWordsKey(),
    };
    if (lastList && sameInputs(listInputs, lastList)) {
      markSelected(selectedId);
      return;
    }
    lastList = listInputs;
    lastSelectedId = selectedId;

    const filtered = elements
      .filter(el => !diskOnly || diskMarked.has(el.id))
      // Asked for by the Proposed chip, a muted type shows too (a proposed pin).
      .filter(el => filters.size > 0 || !muted.has(el.type) || diskOnly || origin.proposedOnly)
      // Tour-quiet machinery (the calendar construct) stays out of the list
      // while touring — an element appearing unannounced in the sidebar is
      // exactly the confusion the progressive build-up prevents.
      .filter(el => !isTourFlagActive() || !isQuietRef(`${el.type}:${el.name}`))
      .filter(el => filters.size === 0 || filters.has(el.type))
      .filter(el => !superFilter || String((el as Record<string, unknown>).supertype ?? '').trim() === superFilter)
      .filter(el => !subtypeFilter || String((el as Record<string, unknown>).subtype ?? '').trim() === subtypeFilter)
      .filter(el => !origin.madeBy || madeByOf(el, origin.kinds) === origin.madeBy)
      .filter(el => !origin.proposedOnly || isProposed(el))
      // The room hides when showing the world whole; a supertype picked by its chip is asked for, so it shows.
      .filter(el => !origin.hideRoom || superFilter !== null || !isRoomElement(el))
      // The reading aids hide by their own switch alone: a supertype chip never brings them back (1.101's G5).
      .filter(el => !origin.hideAids || !isReadingAid(el))
      // Same match language as the command palette (name/alias/taxonomy/
      // description) — its "see all →" hands queries here and must never
      // under-deliver (core/element-search.ts).
      .filter(el => !query || elementMatchesQuery(el, query))
      // `name` is typed non-optional, but the Folder Format welcomes files
      // written by other tools, and a JSON file on disk with no name key is
      // `undefined` at runtime — which threw here and broke the whole list.
      // Every sibling sort site already guards (writing-sidebar, worlds-sidebar,
      // context-pane-lists); this was the one that did not.
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));

    if (filtered.length === 0) {
      // Empty ≠ loading: during activation the cache is priming from disk.
      // Empty world says nothing here — the pulsing + button and the home
      // onboarding tiles carry it.
      const msg = state.data.loading
        ? openingLine(state.data.loadingProgress)
        : elements.length === 0
          ? ''
          // A world that holds only its reading aids, hidden by their switch (the code gate's C9).
          : origin.hideAids && elements.every(el => isReadingAid(el))
            ? 'Only this world\'s reading aids so far. Home shows them; the chip above lists them.'
            : 'No elements match the current filter.';
      listEl.innerHTML = msg ? `<div class="atlas-pane-empty">${msg}</div>` : '';
      return;
    }

    // Index which location ids have at least one map anchored to them, so
    // the renderer can paint a small map icon on those Location rows. Built
    // once per render rather than scanning per-row. (DESIGN_MAPS.md §10b N1
    // fix #5 — affordance "this place has maps.")
    const locationsWithMaps = new Set<string>();
    for (const el of elements) {
      if (el.type !== 'map') continue;
      const loc = (el as { location?: unknown }).location;
      if (typeof loc === 'string' && loc) locationsWithMaps.add(loc);
    }

    // Index which element ids have presence on the CURRENTLY ACTIVE map
    // (Titus's request). Two kinds of presence:
    //   - a pin on the active map references this element → presence
    //   - this element is a zone with a marker on the active map → presence
    // Renders as a small map icon left of the row's category label,
    // signalling "this element is placed on the open map." (`activeMapId`
    // is resolved above, with the list memo's inputs.)
    const elementsOnActiveMap = new Set<string>();
    if (activeMapId) {
      for (const e of elements) {
        if (e.type === 'pin') {
          const pin = e as { element_id?: string; map_id?: string };
          if (pin.map_id === activeMapId && typeof pin.element_id === 'string') {
            elementsOnActiveMap.add(pin.element_id);
          }
        } else if (e.type === 'marker') {
          const marker = e as { zone_id?: string; map_id?: string };
          if (marker.map_id === activeMapId && typeof marker.zone_id === 'string') {
            elementsOnActiveMap.add(marker.zone_id);
          }
        }
      }
      for (const id of locationsByZone(elements, activeMapId)) elementsOnActiveMap.add(id);
    }

    const worldState = state.registry.worlds.find(w => w.id === state.active?.worldId)?.state;
    listEl.innerHTML = filtered
      .map(el =>
        renderElementRow(
          el,
          el.id === selectedId,
          locationsWithMaps.has(el.id),
          elementsOnActiveMap.has(el.id),
          flashingIds.has(el.id),
          knownSet ? !knownSet.has(el.id) : false,
          tourFreshIds.has(el.id) && isTourFlagActive(),
          diskMarked.has(el.id),
          worldState,
        ),
      )
      .join('');
  }

  // Auto-pull flash (W5): the document-level listener delegates to the
  // module-scoped `triggerFlashForIds`. Storing flashing ids out of DOM lets
  // the next render (triggered by pullNowAndRefresh's patchSlice) re-emit
  // the attribute, so the animation isn't wiped mid-flight.
  function handlePulledIds(ev: Event): void {
    const detail = (ev as CustomEvent<{ ids?: string[] }>).detail;
    const ids = detail?.ids;
    if (!ids || ids.length === 0) return;
    triggerFlashForIds(ids);
  }
  document.addEventListener('atlas:pulled-ids', handlePulledIds);
  // Tour arrivals: a SUBTLE, STICKY highlight on the step's newly
  // revealed rows — replaced wholesale on every step-enter dispatch (an empty
  // list clears it), no timer, no animation. Distinct channel from the
  // auto-pull flash: the flash says "changed under your nose", this says
  // "these just joined the world you are being shown".
  function handleTourFresh(ev: Event): void {
    const ids = (ev as CustomEvent<{ ids?: string[] }>).detail?.ids ?? [];
    tourFreshIds.clear();
    for (const id of ids) tourFreshIds.add(id);
    for (const fn of mountedRerenders) fn();
  }
  document.addEventListener('atlas:tour-fresh-ids', handleTourFresh);
  mountedRerenders.add(render);

  const unsubState = subscribe(render);
  const unsubHash = onHashChange(render);
  const unsubDisk = onDiskNotice(render);
  render();
  return () => {
    unsubState();
    unsubHash();
    unsubDisk();
    rows.stop();
    mountedRerenders.delete(render);
    document.removeEventListener('atlas:pulled-ids', handlePulledIds);
    document.removeEventListener('atlas:tour-fresh-ids', handleTourFresh);
  };
}

/** Pan the active map tab to an element's on-map placement (a pin's coords or a
 *  zone's marker centroid). Returns true iff a target resolved and a pan was
 *  issued; the caller falls through to opening the element otherwise. The
 *  active-map resolution mirrors the render pass that decides the badge. */
function locateOnActiveMap(id: string): boolean {
  const ui = getState().ui;
  const active = ui.rightTabs[ui.rightActiveIndex];
  const activeMapId = active && active.kind === 'map' ? active.mapId : null;
  if (!activeMapId) return false;
  const target = locateTargetFor(getState().data.elements, id, activeMapId);
  if (!target) return false;
  // A located pin shows, whatever the map's date.
  revealPinsOnMap(activeMapId, id);
  panMapTabTo(activeMapId, target.x, target.y, hasPinOn(getState().data.elements, id, activeMapId) ? 'pin' : 'spot');
  showRightPane(); // a phone's map is behind this list
  return true;
}

function renderElementRow(
  el: Element,
  selected: boolean,
  hasMap: boolean,
  onActiveMap: boolean,
  flash: boolean,
  lensDimmed: boolean,
  tourFresh = false,
  diskChanged = false,
  worldState?: string,
): string {
  const icon = ELEMENT_ICONS[el.type] ?? 'category';
  const cls = ['atlas-row', selected ? 'selected' : '', lensDimmed ? 'atlas-row-lens-dim' : '']
    .filter(Boolean).join(' ');
  const flashAttr = (flash ? ' data-flash="true"' : '')
    + (tourFresh ? ' data-tour-fresh="true"' : '')
    + (diskChanged ? ' data-disk-changed="true"' : '');
  // The live folder's mark: changed on disk, until opened or dismissed.
  const diskDot = diskChanged ? '<span class="atlas-row-disk-dot" title="Changed on disk"></span>' : '';
  // hasMap is set only for Location rows that have at least one map anchored.
  // Renders a small cyan-tinted map glyph between the name and the type chip.
  const mapBadge = hasMap
    ? `<span class="material-symbols-outlined atlas-elements-row-mapbadge" title="This ${escapeAttr(typeName('location'))} has at least one ${escapeAttr(typeName('map'))}">map</span>`
    : '';
  // onActiveMap is set for any element with presence on the currently active
  // map (pin pointing at it, or zone with a marker on the map). Different
  // semantic from `hasMap`: hasMap says "this place anchors a map"; onActiveMap
  // says "this element is rendered on the map you're looking at right now."
  // Rendered just left of the type chip, anchored right.
  const onMapBadge = onActiveMap
    ? `<span class="material-symbols-outlined atlas-elements-row-onmap-badge" title="Locate on the open map">place</span>`
    : '';
  // draggable=true on every row except maps and zones. Map elements appear
  // in the list but can't be pin targets (DESIGN_MAPS.md §1.4); zones can't
  // be pin targets either (constructed via markers, never pinned). Setting
  // the attribute selectively avoids even the start gesture.
  const draggable = (el.type !== 'map' && el.type !== 'zone') ? 'draggable="true"' : '';
  // Reserved-taxonomy mark (D9b): quiet grey sparkle left of the type label
  // when the element's supertype/subtype carries atlas semantics (writing
  // tier / knowledge / page / circle). Same mark family as element detail.
  const reserved = reservedRowHint(el);
  const reservedBadge = reserved
    ? `<span class="material-symbols-outlined atlas-row-reserved" title="${escapeAttr(reserved)}">auto_awesome</span>`
    : '';
  // World-style swatch: the kind's colour, when a rule names it.
  const styled = styleRowHint(getState().styles.rules, el);
  const styleBadge = styled
    ? `<span class="atlas-row-style-swatch" style="background:${escapeAttr(styled.color)}" title="${escapeAttr(styled.title)}"></span>`
    : '';
  // Recorded from play: a record's Event (the record profile's mark) or a
  // Tactical Tangle battle from before the mark carries a quiet glyph. Events
  // only: the stories that tell a run are the ordinary Narratives they are.
  const play = playKindOf(el);
  const chronicleBadge = play
    ? `<span class="material-symbols-outlined atlas-row-chronicle" title="${escapeAttr(`Recorded from play in ${play.kind === 'legacy' ? LEGACY_TOOL_NAME : toolName(play.tool)}`)}">${playGlyph(play)}</span>`
    : '';
  return `
    <div class="${cls}" ${draggable} data-element-id="${escapeAttr(el.id)}" data-element-type="${escapeAttr(el.type)}"${flashAttr} role="button" tabindex="0">
      <span class="material-symbols-outlined">${icon}</span>
      <span class="atlas-row-main">${escapeText(nameOrUnnamed(el, { start: true }))}</span>
      ${diskDot}
      ${mapBadge}
      ${onMapBadge}
      ${chronicleBadge}
      ${reservedBadge}
      ${styleBadge}
      ${proposedRowWord(el)}
      ${hiddenRowWord(el, worldState)}
      <span class="atlas-row-meta">${escapeText(typeName(el.type, { supertype: el.supertype }))}</span>
    </div>
  `;
}


