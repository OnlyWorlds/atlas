/**
 * ElementCreateModal — name + type, creates via the active FolderStore.
 *
 * Layout (matches legacy):
 *   - Name field (autofocused)
 *   - Category autocomplete input with ghost-text suffix completion,
 *     plus icon grid below (20 types: all 22 except pin/marker which are
 *     placed by interacting with maps)
 *   - Tab / Right-Arrow at end of typed input accepts the ghost suggestion
 *   - Click a grid icon to set the type and fill the input
 *   - Submit → FolderStore.createElement → refresh data.elements → navigate
 *     to the new element's detail
 */

import { BaseModal } from './modal-base';
import { keepDialogInSight } from './in-sight';
import { ToastManager } from './toast-manager';
import { problemFor } from '../core/problems';
import { getState, patchSlice } from '../core/state';
import { navigate, elementHash, parseHash } from '../core/router';
import { findUnlinkedMentions, createdToastText } from '../core/unlinked-mentions';
import { getActiveStore, patchElementsFrom } from '../core/active-store';
import { noteHand, reportGesture } from './guide-note';
import { CONTENT_ELEMENT_TYPES, type Element, type ElementType } from '../core/types';
import { ELEMENT_ICONS } from '../core/constants';
import { aTypeName, typeName } from '../core/type-words';
import { escapeText } from '../core/dom-utils';
import { requestPushIfLinked } from '../sync/sync-attach';
import { isKnownOf } from '../sync/known-of';
import { setSidebarModePref } from '../core/ui-prefs';
import { createMapDialog } from './map-create-modal';
import { findExistingNameMatch } from './element-name-match';
import { elementPageHeading, focusArrival } from './focus-arrival';
import { sayQuietly } from './say-quietly';
import { escapeAttr } from '../core/dom-utils';
import { noteTypeMade, typeForNew } from '../core/ui-prefs';
import { TEMPORAL_TYPE_FIELDS } from '../visualization/timeline/temporal-fields';
import { forPointer } from '../core/pointer';
// view-only-ok: opened only through the create door (create-element-door.ts) or a link field's create, both closed on a view-only world (conv. 149).

/**
 * Types offered in the create modal.
 *
 * Zones are deliberately omitted: they're constructed only by placing
 * markers on a map, never as standalone elements via the create grid.
 * Marker-driven zone creation arrives with the zoner port. Pins and
 * markers are also omitted — both are placed via map interactions.
 */
const CREATE_TYPES: ElementType[] = [...CONTENT_ELEMENT_TYPES, 'map'];

/** Whether New element can make this type (a Pin, Marker or Zone is made on a map, never here). */
export function isCreatableType(type: ElementType): boolean {
  return CREATE_TYPES.includes(type);
}

/** This element's square on the Home on screen, when it stands whole inside what is seen of Home; one below the fold is not seen. */
function seenHomeSquare(id: string): HTMLElement | null {
  const home = document.querySelector<HTMLElement>('.atlas-world-home');
  const square = [...(home?.querySelectorAll<HTMLElement>('[data-role="home-grid"] [data-grid-id]') ?? [])]
    .find(s => s.getAttribute('data-grid-id') === id);
  if (!home || !square || square.closest('[hidden]')) return null;
  const [s, h] = [square.getBoundingClientRect(), home.getBoundingClientRect()];
  return s.top >= h.top && s.bottom <= Math.min(h.bottom, window.innerHeight) ? square : null;
}

const NO_MENTIONS = { total: 0, narratives: [], terms: [] };

/**
 * The page of what was made opens: its name takes the focus as it draws, when the focus would be lost otherwise
 * (on the page's body, or on something in the page that goes). A press outside it that opened the dialog, the
 * sidebar's +, keeps it: its next Enter makes the next one, where the name's Enter would rename this one.
 * False when the press kept it.
 */
function arriveAtName(id: string): boolean {
  const at = document.activeElement;
  if (at && at !== document.body && !at.closest('.atlas-middle')) return false;
  focusArrival(elementPageHeading(id));
  return true;
}

export interface ElementCreateOptions {
  /** Pre-select a type (otherwise the type made last, or the default from Settings: `typeForNew`). */
  initialType?: ElementType;
  /**
   * `initialType` came from the element list's one filter: a line under the kinds says so, until
   * another kind is picked (a creator's walk took the preselected kind for a silent default).
   */
  typeFromFilter?: boolean;
  /**
   * With `onCreated`: this dialog stands on the type made last, as New does. The map's right-click sets it
   * (houses come in rows); a create from selected words does not, since a story names what it names.
   */
  staysOnLastType?: boolean;
  /**
   * No type is chosen as it opens: Create waits until one is, and Enter in the name goes to the types. For whoever
   * was just shown a few types and has another in mind: a name and Enter must not make the wrong one.
   */
  noTypeYet?: boolean;
  /** Pre-fill the name field. */
  initialName?: string;
  /**
   * Hide these types from the grid (and reject in matchCategory). Used by
   * the contextual right-click-on-map flow to drop 'map' — pins don't target
   * maps in atlas (DESIGN_MAPS.md §1.4).
   */
  excludeTypes?: ElementType[];
  /**
   * Called after the element is created. Receives both the new id AND the
   * resolved element type — callers like the contextual pin-drop in map-tab
   * need the type to construct a valid pin body (server requires
   * `element_type` when `element_id` is set).
   */
  onCreated?: (id: string, type: ElementType) => void;
  /**
   * Also called after a successful create, but — unlike `onCreated` — has NO
   * effect on the map inline-create delegation check. For side effects like
   * the elements-sidebar clearing its search after a prefilled create.
   */
  afterCreate?: (id: string, type: ElementType) => void;
  /**
   * The caller reports the guide's gesture itself (a link field's create
   * writes the link, and that commit is the gesture), so the create is silent.
   * A caller with `onCreated` is contextual too, and silent the same way.
   */
  reportsOwnGesture?: boolean;
  /**
   * NPM mode (DESIGN_MAPS.md §3.7). When set, the name field gets ghost-line
   * autocomplete against existing elements of the currently-selected category;
   * TAB at end of input accepts the suggestion and flips the submit button
   * to `Place`, which calls `onPlaceExisting(id, type)` instead of creating a
   * new element. Multi-match tiebreaker = latest `local_updated_at`.
   */
  enablePlaceExisting?: boolean;
  /**
   * Called when the user submits a Place — drop a pin pointing at an existing
   * element. Receives the existing element's id and type.
   */
  onPlaceExisting?: (id: string, type: ElementType) => void;
  /** Override the modal title. Default: 'New Location', by the type that is lit. */
  title?: string;
  /**
   * Extra fields merged into the created element body — e.g. the knowledge
   * room's "+ new circle" passes `{ subtype: 'circle' }` so the tag lands in
   * the same write as the create (no follow-up patch). The user-typed name
   * wins over any collision. Ignored by the inline map-create delegate flow.
   */
  extraData?: Record<string, unknown>;
  /** A sentence of theirs among `extraData` that is this one's Description: shown, so nobody makes what they can't see. */
  comesAlong?: string;
  /**
   * Skip the post-create `navigate(elementHash(...))` jump. Used by flows
   * that want to stay in their current view after creation — e.g. the writing
   * workspace's inline element creation, which replaces selected prose with
   * an ow:// chip and shouldn't navigate the user out of the room.
   */
  suppressNavigate?: boolean;
  /**
   * Charts-context create. The chart can only show DATED elements, so
   * a bare create silently never appears — the vanish class the drag-to-date
   * gate killed. With this set: (a) types without a start-date field render
   * greyed-out in the grid (visible but disabled — teaches the difference)
   * and are excluded from category matching; (b) a Date field appears under
   * Name, prefilled with `defaultDate` (empty without one) and labeled with the selected type's
   * real start field; (c) the date is REQUIRED and merged into the create
   * body, so the new element lands on the chart immediately.
   */
  temporalContext?: { defaultDate?: number };
  /**
   * Guided-tour mode: the REAL dialog with the script locked — the type grid
   * offers only `initialType` and the name input is read-only. Pair with
   * `overrideCreate`.
   */
  lockAll?: boolean;
  /**
   * Replace the create path entirely: the tour writes its baked element
   * (fixed id + fields) instead of minting a fresh one. The modal validates,
   * calls this, and closes; no toast, no navigate (the override routes).
   */
  overrideCreate?: () => Promise<void>;
  /**
   * Skip the modal's own success toast (override flows toast or route
   * themselves). Read at the toast site: it used to be declared and passed
   * and never consulted, working only by accident because `overrideCreate`
   * returns before the toast block — a flag that lied about what it did.
   */
  suppressToast?: boolean;
}

export class ElementCreateModal extends BaseModal {
  private toasts: ToastManager;
  private opts: ElementCreateOptions;
  private selected: ElementType;
  private typeButtons = new Map<ElementType, HTMLButtonElement>();
  private typeInput!: HTMLInputElement;
  private ghostTyped!: HTMLSpanElement;
  private ghostSuffix!: HTMLSpanElement;
  // NPM (DESIGN_MAPS.md §3.7) — when an existing-name autocomplete is accepted
  // via TAB, the submit button flips to "Place" and we remember which element
  // to point the new pin at. Cleared when the user edits the name back to
  // something that no longer matches the accepted suggestion.
  private placingExistingId: string | null = null;
  private nameInput!: HTMLInputElement;
  private nameGhostTyped!: HTMLSpanElement;
  private nameGhostSuffix!: HTMLSpanElement;
  private modeChip!: HTMLSpanElement;
  private submitBtn!: HTMLButtonElement;
  // B1: typed text that matches NO type used to leave the last match
  // selected ("p" picked Phenomenon, "plan" kept it, Create made one). Now an
  // unmatched type field means NO type is chosen: the grid clears, a line says
  // so, and Create stays off until a type is picked.
  private noType = false;
  private typeHint!: HTMLElement;
  private fromFilter: HTMLElement | null = null;
  /** The preselected type is the one made last, not the caller's and not the setting. */
  private asLast = false;
  private titleText: ChildNode | null = null;
  /** The Location whose page this was opened from: whoever is made there is offered that one. */
  private begunOn: string | null = null;

  constructor(toasts: ToastManager, opts: ElementCreateOptions = {}) {
    super();
    this.toasts = toasts;
    this.opts = opts;
    // Explicit caller type wins; otherwise the type made last in this world, and
    // before the first the user's default (Settings, Elements). buildModal re-validates
    // against the effective (post-exclude) type set so an excluded one can't stick.
    const stands = typeForNew(this.keepsType() ? getState().active?.worldId : undefined);
    this.selected = opts.initialType ?? stands.type;
    this.asLast = !opts.initialType && stands.asLast;
  }

  /** Whether the type is this dialog's own question: a free New, or a caller that says it is one. */
  private keepsType(): boolean {
    return !this.opts.lockAll && !this.opts.temporalContext && (!this.opts.onCreated || !!this.opts.staysOnLastType);
  }

  /** Types this modal instance offers — CREATE_TYPES minus opts.excludeTypes.
   *  Under temporalContext, dateless types stay VISIBLE in the grid (greyed)
   *  but are not selectable — so they're excluded here, and renderTypeGrid
   *  draws them disabled separately. */
  private effectiveTypes(): ElementType[] {
    // Tour lock: the grid offers exactly the scripted type.
    if (this.opts.lockAll && this.opts.initialType) return [this.opts.initialType];
    let types = CREATE_TYPES;
    if (this.opts.excludeTypes?.length) {
      const excluded = new Set(this.opts.excludeTypes);
      types = types.filter(t => !excluded.has(t));
    }
    if (this.opts.temporalContext) {
      types = types.filter(t => !!TEMPORAL_TYPE_FIELDS[t]);
    }
    return types;
  }

  /** The selected type's start-date field name (temporalContext only). */
  private startFieldOf(type: ElementType): string | null {
    return TEMPORAL_TYPE_FIELDS[type]?.start ?? null;
  }

  open(): void {
    if (!getState().active) {
      this.toasts.error('Open a world from the sidebar first.');
      return;
    }
    if (!getActiveStore()) {
      this.toasts.error('This world is not open. Open it from the sidebar, then try again.');
      return;
    }
    const page = parseHash(window.location.hash);
    const on = page.mode === 'element' ? getState().data.elements.find(e => e.id === page.elementId) : undefined;
    this.begunOn = on?.type === 'location' && !isKnownOf(on) ? on.id : null;
    this.modal = this.buildModal();
    this.show();
    keepDialogInSight(this.modal, this.modal.querySelector<HTMLElement>('.atlas-modal-panel')!);
    queueMicrotask(() => {
      // Tour lock (Titus): the name is readonly and scripted, so the
      // usual focus+select — a blue selection inviting typing — misleads.
      // Focus the Create button instead; Enter still advances.
      if (this.opts.lockAll) {
        this.modal?.querySelector<HTMLButtonElement>('[data-action="create"]')?.focus();
        return;
      }
      const input = this.modal?.querySelector<HTMLInputElement>('input[name="element-name"]');
      input?.focus();
      input?.select();
    });
  }

  private buildModal(): HTMLElement {
    const placeMode = !!this.opts.enablePlaceExisting;
    const { overlay, body, panel } = this.buildModalShell({
      title: this.opts.title ?? 'New element', // the type's own word comes with it (sayTitle)
      dataModal: 'create-element',
    });

    // Mode chip — visible only after a TAB-accept in NPM mode. Appended next
    // to the title for inline placement signal ("placing existing · char").
    this.modeChip = document.createElement('span');
    this.modeChip.className = 'atlas-modal-title-chip';
    this.modeChip.setAttribute('data-role', 'mode-chip');
    this.modeChip.hidden = true;
    const titleEl = panel.querySelector<HTMLElement>('.atlas-modal-title');
    this.titleText = titleEl?.firstChild ?? null;
    if (titleEl) titleEl.appendChild(this.modeChip);

    const nameFieldHtml = placeMode
      ? `<label class="atlas-modal-field">
          <span>Name</span>
          <div class="atlas-input-ghost-wrap">
            <span class="atlas-input-ghost"><span class="name-ghost-typed"></span><span class="name-ghost-suffix"></span></span>
            <input class="atlas-input" type="text" name="element-name" placeholder="${forPointer('Element name (TAB to place existing)', 'Element name')}" autocomplete="off" value="${escapeAttr(this.opts.initialName ?? '')}" />
          </div>
        </label>`
      : `<label class="atlas-modal-field">
          <span>Name</span>
          <input class="atlas-input" type="text" name="element-name" placeholder="Element name" autocomplete="off" value="${escapeAttr(this.opts.initialName ?? '')}"${this.opts.lockAll ? ' readonly' : ''} />
        </label>`;

    // Charts-context: the Date row, prefilled; its label names the
    // selected type's REAL start field and re-labels on type change.
    const dateFieldHtml = this.opts.temporalContext
      ? `<label class="atlas-modal-field" data-role="date-field">
          <span data-role="date-label">Date</span>
          <input class="atlas-input" type="number" name="element-date" autocomplete="off" ${this.opts.temporalContext.defaultDate === undefined ? 'value="" placeholder="The year it happened, such as 120"' : `value="${escapeAttr(String(this.opts.temporalContext.defaultDate))}"`} />
        </label>`
      : '';

    body.innerHTML = `
      <form data-form="create-element">
        ${nameFieldHtml}
        ${dateFieldHtml}
        ${this.opts.comesAlong ? `<div class="atlas-modal-field" data-role="comes-along"><span>Description</span><p class="atlas-create-along"><bdi>${escapeText(this.opts.comesAlong)}</bdi></p></div>` : ''}
        <div class="atlas-modal-field">
          <span>Type</span>
          <div class="atlas-input-ghost-wrap">
            <span class="atlas-input-ghost"><span class="ghost-typed"></span><span class="ghost-suffix"></span></span>
            <input class="atlas-input" type="text" name="element-type" placeholder="Type to filter (e.g. 'char')" autocomplete="off" />
          </div>
          <div class="atlas-modal-hint atlas-modal-hint-warn atlas-create-type-hint" data-role="type-hint" hidden></div>
          <div class="atlas-create-type-grid" data-role="type-grid"></div>
          <div class="atlas-modal-hint" data-role="type-from-filter" hidden></div>
        </div>
        <div class="atlas-modal-error" data-role="error" hidden></div>
        <div class="atlas-modal-actions">
          <button type="button" class="atlas-btn-ghost" data-action="cancel">Cancel</button>
          <button type="submit" class="atlas-btn-primary" data-action="create">Create</button>
        </div>
      </form>
    `;

    // Capture the category input + ghost spans.
    this.typeInput = body.querySelector<HTMLInputElement>('input[name="element-type"]')!;
    this.ghostTyped = body.querySelector<HTMLSpanElement>('.ghost-typed')!;
    this.ghostSuffix = body.querySelector<HTMLSpanElement>('.ghost-suffix')!;
    this.typeHint = body.querySelector<HTMLElement>('[data-role="type-hint"]')!;

    // Guard: if the preselected type (from opts or the user default) isn't in
    // the effective set — e.g. default is 'map' but this contextual flow
    // excludes it — fall back to the first offered type so the grid + input
    // always reflect a real, selectable category.
    const effectiveForInit = this.effectiveTypes();
    if (!effectiveForInit.includes(this.selected)) {
      this.selected = effectiveForInit[0] ?? 'character';
      this.asLast = false;
    }

    // Render the type grid + initial input value + initial ghost state.
    const grid = body.querySelector<HTMLElement>('[data-role="type-grid"]')!;
    this.renderTypeGrid(grid);
    this.typeInput.value = typeName(this.selected);
    this.fromFilter = body.querySelector<HTMLElement>('[data-role="type-from-filter"]');
    if (this.fromFilter && this.opts.typeFromFilter && this.opts.initialType === this.selected && !this.opts.lockAll) {
      this.fromFilter.textContent = `${aTypeName(this.selected, { start: true })}, since the list shows only ${typeName(this.selected, { many: true })}. Pick another type above to change it.`;
      this.fromFilter.hidden = false;
    } else if (this.fromFilter && this.asLast && this.opts.title) {
      // "New Location" would say it over the name; a caller's own title does not, so a line does.
      const word = typeName(this.selected, { start: true });
      this.fromFilter.textContent = `${/^[aeiou]/i.test(word) ? 'An' : 'A'} ${word}, like the last one you made with New.`;
      this.fromFilter.hidden = false;
    }
    this.sayTitle();
    this.updateGhost();
    this.updateDateLabel(body);

    // Type filtering: best-match category from the typed text → highlight + ghost.
    const effective = this.effectiveTypes();
    // No match → no type (B1). An emptied field keeps whatever state it had:
    // a real selection stays selected, a cleared one stays cleared.
    // The field shows the chosen type's name, so typing into it must replace
    // that name, not extend it ("plan" typed after "character" read as
    // "plancharacter"). Select on focus, mouse included.
    this.typeInput.addEventListener('focus', () => this.typeInput.select());
    this.typeInput.addEventListener('mouseup', (e) => {
      // The click that focused the field keeps the selection; later clicks place the caret.
      if (this.typeInput.dataset.justFocused) e.preventDefault();
      delete this.typeInput.dataset.justFocused;
    });
    this.typeInput.addEventListener('mousedown', () => {
      if (document.activeElement !== this.typeInput) this.typeInput.dataset.justFocused = '1';
    });
    this.typeInput.addEventListener('input', () => {
      const typed = this.typeInput.value.trim();
      const matched = matchCategory(typed, effective);
      if (matched) this.setType(matched);
      else if (typed) this.showNoType(typed);
      else if (this.noType) this.showNoType(null);
      this.updateGhost();
    });

    // Tab or Right-Arrow-at-end accepts the ghost suggestion.
    this.typeInput.addEventListener('keydown', (e) => {
      const ghostVisible = !!this.ghostSuffix.textContent;
      if (!ghostVisible) return;
      const atEnd = this.typeInput.selectionStart === this.typeInput.value.length;
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        this.typeInput.value = typeName(this.selected);
        this.updateGhost();
        this.typeInput.setSelectionRange(this.typeInput.value.length, this.typeInput.value.length);
      } else if (e.key === 'ArrowRight' && atEnd) {
        e.preventDefault();
        this.typeInput.value = typeName(this.selected);
        this.updateGhost();
      }
    });

    // Capture name field + its ghost spans (only present in NPM mode).
    this.nameInput = body.querySelector<HTMLInputElement>('input[name="element-name"]')!;
    if (placeMode) {
      this.nameGhostTyped = body.querySelector<HTMLSpanElement>('.name-ghost-typed')!;
      this.nameGhostSuffix = body.querySelector<HTMLSpanElement>('.name-ghost-suffix')!;
      this.wireNameAutocomplete();
    }

    const form = body.querySelector<HTMLFormElement>('form')!;
    const errorBox = body.querySelector<HTMLElement>('[data-role="error"]')!;
    const cancelBtn = body.querySelector<HTMLButtonElement>('[data-action="cancel"]')!;
    const submitBtn = body.querySelector<HTMLButtonElement>('[data-action="create"]')!;
    this.submitBtn = submitBtn;
    if (this.opts.noTypeYet) {
      this.typeInput.value = '';
      this.showNoType(null);
      this.updateGhost();
      // Nothing was typed wrong: the line asks, it does not warn.
      this.typeHint.classList.remove('atlas-modal-hint-warn');
      this.nameInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || !this.noType) return;
        e.preventDefault();
        this.typeInput.focus();
      });
    }

    cancelBtn.addEventListener('click', (e) => { e.preventDefault(); this.hide(); });

    // B3: the "Name is required" line used to stay up after a name was
    // typed. It goes as soon as the name field has text again.
    this.nameInput.addEventListener('input', () => {
      if (errorBox.dataset.reason === 'name' && this.nameInput.value.trim()) {
        errorBox.hidden = true;
        delete errorBox.dataset.reason;
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      delete errorBox.dataset.reason;
      const nameInput = form.querySelector<HTMLInputElement>('input[name="element-name"]')!;
      const name = nameInput.value.trim();
      if (!name) {
        errorBox.textContent = 'An element needs a name.';
        errorBox.dataset.reason = 'name';
        errorBox.hidden = false;
        nameInput.focus();
        return;
      }
      // B1: an unmatched type field is no type at all; never fall back to the
      // last match.
      if (this.noType) {
        this.typeInput.focus();
        return;
      }
      if (!this.effectiveTypes().includes(this.selected)) {
        errorBox.textContent = 'Pick a type';
        errorBox.hidden = false;
        return;
      }

      // Tour override: the tour writes its baked element instead of minting
      // one. Validated above; close and hand off — the override routes.
      if (this.opts.overrideCreate) {
        const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Creating…'; }
        try {
          await this.opts.overrideCreate();
          this.hide();
        } catch (err) {
          console.error('[element-create] scripted create failed:', err);
          errorBox.textContent = problemFor(err, { inline: true, doing: 'creating the element' }).sentence;
          errorBox.hidden = false;
          if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Create'; }
        }
        return;
      }

      // Charts-context: the date is required — an undated create can't appear
      // on the chart, and a write that succeeds invisibly is the vanish class.
      let temporalDate: number | null = null;
      if (this.opts.temporalContext) {
        const dateInput = form.querySelector<HTMLInputElement>('input[name="element-date"]')!;
        const parsed = dateInput.value.trim() === '' ? NaN : Number(dateInput.value);
        if (!Number.isFinite(parsed)) {
          errorBox.textContent = 'Type a date first: it is what places it on the chart.';
          errorBox.hidden = false;
          dateInput.focus();
          return;
        }
        temporalDate = parsed;
      }

      // NPM Place mode — short-circuit the create path. Drop a pin at the
      // existing element and exit. No createElement, no state.data refresh.
      // The caller's onPlaceExisting handles the pin write.
      if (this.placingExistingId) {
        const targetId = this.placingExistingId;
        const targetEl = getState().data.elements.find(e => e.id === targetId);
        if (!targetEl) {
          errorBox.textContent = 'That element is not in this world any more.';
          errorBox.hidden = false;
          this.clearPlaceExisting();
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = 'Placing…';
        cancelBtn.hidden = true;
        try {
          this.hide();
          this.opts.onPlaceExisting?.(targetEl.id, targetEl.type);
        } catch (err) {
          console.error('[element-create] place existing failed:', err);
          errorBox.textContent = problemFor(err, { inline: true, doing: 'placing the pin' }).sentence;
          errorBox.hidden = false;
          submitBtn.disabled = false;
          submitBtn.textContent = 'Place';
          cancelBtn.hidden = false;
        }
        return;
      }

      this.holdFocus(submitBtn);
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating…';
      cancelBtn.hidden = true;
      try {
        // Type=map gets a different flow: don't create a bare element first
        // and then configure. Instead delegate to createMapDialog which
        // gathers all the map's info (name, location, image, advanced
        // fields) and creates a fully-formed map on submit. Cancel = nothing
        // is created. Eliminates the "bare empty map left behind on cancel"
        // wart the post-create-configure flow had. The element-create grid
        // serves as the entry point; the proper map modal owns the data.
        // The type as it was pressed: another square can be pressed while this one is made.
        const type = this.selected;
        const willCreateMapInline = type === 'map' && !this.opts.onCreated;
        if (willCreateMapInline) {
          this.hide();
          const result = await createMapDialog(this.toasts, { initialName: name, pageOpens: !this.opts.suppressNavigate });
          if (!result) return; // user cancelled — no element created
          // afterCreate must fire on this path too (it clears the sidebar
          // search takeover) — only onCreated is deliberately skipped here,
          // since its absence is what routed us to the inline map flow.
          this.opts.afterCreate?.(result.map.id, 'map');
          patchSlice('ui', { ...getState().ui, selectedElementId: result.map.id });
          // suppressNavigate must hold on this path too — the home tour's map
          // tile stays on home like every other tile (Titus's smoke).
          if (!this.opts.suppressNavigate) {
            const worldId = getState().active?.worldId;
            if (worldId) {
              navigate(elementHash(worldId, result.map.id));
              if (!arriveAtName(result.map.id)) sayQuietly(createdToastText('map', result.map.name ?? name, NO_MENTIONS));
            }
          }
          return;
        }

        const store = getActiveStore()!;
        const madeIn = getState().active?.worldId;
        const startField = this.opts.temporalContext ? this.startFieldOf(type) : null;
        const temporalData = startField && temporalDate != null ? { [startField]: temporalDate } : {};
        const el = await store.createElement(type, { ...this.opts.extraData, ...temporalData, name } as Partial<Element>);
        // A type a caller asked for (a father from the family, a Location for a pin) says nothing of the next New.
        if (this.keepsType() && (!this.opts.initialType || this.opts.typeFromFilter)) {
          if (madeIn) noteTypeMade(madeIn, type);
        }
        // The world switched while it was made: the element is in the old world's folder, and nothing below
        // (selection, toast, callbacks, navigation) belongs to the world on screen now.
        if (!patchElementsFrom(store, await store.listElements())) {
          this.hide();
          return;
        }
        // Creating an element flips the sidebar to elements mode so the new
        // row is visible (mirrors the create-world flip). Persisted
        // as the user's preference, same as the world flow.
        if (getState().ui.sidebarMode !== 'elements') {
          patchSlice('ui', { ...getState().ui, sidebarMode: 'elements', selectedElementId: el.id });
          setSidebarModePref('elements');
        } else {
          patchSlice('ui', { ...getState().ui, selectedElementId: el.id });
        }
        // Charts-context callers toast their own, more specific confirmation
        // ("Created X at 60" + peek) — a second generic toast here doubles it.
        // Nor where the person sees what they made (1.129.0): its own page opens, or its square stands on the
        // Home they are on. There only what the toast adds is said: the mentions waiting to be linked.
        const onHome = this.opts.suppressNavigate ? seenHomeSquare(el.id) : null;
        let toasted = false;
        if (!this.opts.temporalContext && !this.opts.suppressToast) {
          const mentions = findUnlinkedMentions(el, getState().data.elements);
          const seen = !this.opts.suppressNavigate || onHome !== null;
          if (!seen || mentions.total > 0) {
            this.toasts.success(createdToastText(type, el.name, mentions));
            toasted = true;
          }
        }
        this.hide();
        this.opts.onCreated?.(el.id, type);
        this.opts.afterCreate?.(el.id, type);
        requestPushIfLinked();

        if (!this.opts.suppressNavigate) {
          const worldId = getState().active?.worldId;
          if (worldId) {
            navigate(elementHash(worldId, el.id));
            // Whoever hears the page hears what was made: its name, the toast, or a line of its own, one of them.
            if (!arriveAtName(el.id) && !toasted) sayQuietly(createdToastText(type, el.name, NO_MENTIONS));
          }
        } else if (onHome) {
          // On Home the square says it, when the dialog's opener is gone and its caller gave the focus to nothing.
          setTimeout(() => {
            if (document.activeElement === document.body) seenHomeSquare(el.id)?.focus({ preventScroll: true });
          }, 0);
        }
        // The guide hears the create last: after the dialog closed, its
        // callbacks ran and the page moved, so a note lands where the person is.
        // A contextual create says nothing, and is still made by hand (the next offer of a Location reads it).
        if (!this.opts.onCreated && !this.opts.reportsOwnGesture) reportGesture({ kind: 'created', id: el.id, ...(this.begunOn ? { on: this.begunOn } : {}) });
        else noteHand({ kind: 'created', id: el.id });
      } catch (err) {
        console.error('[element-create] failed:', err);
        errorBox.textContent = problemFor(err, { inline: true, doing: 'creating the element' }).sentence;
        errorBox.hidden = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create';
        cancelBtn.hidden = false;
      }
    });

    return overlay;
  }

  /** Re-label the charts-context Date row with the selected type's real
   *  start field ("Date · grant_date") so the user learns which field this is. */
  private updateDateLabel(scope?: HTMLElement): void {
    if (!this.opts.temporalContext) return;
    const root = scope ?? this.modal;
    const label = root?.querySelector<HTMLElement>('[data-role="date-label"]');
    const field = this.startFieldOf(this.selected);
    if (label && field) label.textContent = `Date · ${field}`;
  }

  /** B1: no type chosen. `typed` is the unmatched text, or null when the
   *  field was emptied after a miss. Create stays off until a type is picked. */
  private showNoType(typed: string | null): void {
    this.noType = true;
    // No type chosen: the filter's line no longer says why one is.
    if (this.fromFilter) this.fromFilter.hidden = true;
    this.sayTitle();
    this.typeButtons.forEach(btn => btn.classList.remove('active'));
    this.typeHint.textContent = typed
      ? `No type called "${typed}". Pick one below.`
      : 'Pick a type below.';
    this.typeHint.classList.add('atlas-modal-hint-warn');
    this.typeHint.hidden = false;
    if (this.submitBtn) this.submitBtn.disabled = true;
    if (this.placingExistingId) this.clearPlaceExisting();
  }

  /**
   * "New Location", right over the name: whoever types a name and presses Enter sees which type it becomes,
   * now that New stands on the last one. A caller's own title stays, and the tour's.
   */
  private sayTitle(): void {
    if (!this.titleText || this.opts.title || this.opts.lockAll) return;
    this.titleText.textContent = this.noType ? 'New element' : `New ${typeName(this.selected, { start: true })}`;
  }

  private clearNoType(): void {
    if (!this.noType) return;
    this.noType = false;
    this.typeHint.hidden = true;
    this.typeHint.textContent = '';
    if (this.submitBtn) this.submitBtn.disabled = false;
  }

  private setType(type: ElementType): void {
    this.clearNoType();
    // The filter's line is true only for the kind it named.
    if (this.fromFilter && type !== this.selected) this.fromFilter.hidden = true;
    this.selected = type;
    this.sayTitle();
    this.typeButtons.forEach((btn, t) => btn.classList.toggle('active', t === type && !this.opts.lockAll));
    this.updateDateLabel();
    // Category change invalidates any accepted place-existing selection — the
    // selected element belonged to the prior category. Drop back to Create.
    if (this.placingExistingId) this.clearPlaceExisting();
    // Refresh the name-field ghost against the new category's candidates.
    if (this.opts.enablePlaceExisting) this.updateNameGhost();
  }

  /**
   * Wire ghost-line autocomplete on the name field (NPM mode, DESIGN_MAPS.md
   * §3.7). On every keystroke, compute the best candidate name and render the
   * ghost suffix. TAB at end of typed input accepts → place mode.
   */
  private wireNameAutocomplete(): void {
    this.nameInput.addEventListener('input', () => {
      // User editing → ghost may stale; recompute. Also bail out of place mode
      // if the typed text no longer matches the chosen suggestion exactly.
      if (this.placingExistingId) {
        const target = getState().data.elements.find(e => e.id === this.placingExistingId);
        if (!target || this.nameInput.value.trim() !== (target.name ?? '').trim()) {
          this.clearPlaceExisting();
        }
      }
      this.updateNameGhost();
    });

    this.nameInput.addEventListener('keydown', (e) => {
      const ghostVisible = !!this.nameGhostSuffix.textContent;
      if (!ghostVisible) return;
      const atEnd = this.nameInput.selectionStart === this.nameInput.value.length;
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        this.acceptNameGhost();
      } else if (e.key === 'ArrowRight' && atEnd) {
        e.preventDefault();
        this.acceptNameGhost();
      }
    });
  }

  private updateNameGhost(): void {
    if (!this.opts.enablePlaceExisting) return;
    const typed = this.nameInput.value;
    if (!typed) {
      this.nameGhostTyped.textContent = '';
      this.nameGhostSuffix.textContent = '';
      return;
    }
    const match = findExistingNameMatch(typed, this.selected, getState().data.elements);
    if (!match) {
      this.nameGhostTyped.textContent = '';
      this.nameGhostSuffix.textContent = '';
      return;
    }
    this.nameGhostTyped.textContent = typed;
    this.nameGhostSuffix.textContent = match.name.slice(typed.length);
  }

  private acceptNameGhost(): void {
    const match = findExistingNameMatch(this.nameInput.value, this.selected, getState().data.elements);
    if (!match) return;
    this.nameInput.value = match.name;
    this.placingExistingId = match.id;
    this.nameGhostTyped.textContent = '';
    this.nameGhostSuffix.textContent = '';
    this.modeChip.hidden = false;
    this.modeChip.textContent = `placing existing · ${typeName(match.type)}`;
    this.submitBtn.textContent = 'Place';
    this.nameInput.setSelectionRange(match.name.length, match.name.length);
  }

  private clearPlaceExisting(): void {
    this.placingExistingId = null;
    this.modeChip.hidden = true;
    this.modeChip.textContent = '';
    this.submitBtn.textContent = 'Create';
  }

  private updateGhost(): void {
    const typed = this.typeInput.value;
    if (!typed || this.noType) {
      this.ghostTyped.textContent = '';
      this.ghostSuffix.textContent = '';
      return;
    }
    const matchedName = typeName(this.selected);
    if (matchedName.toLowerCase().startsWith(typed.toLowerCase()) && typed.length < matchedName.length) {
      // Ghost only shows when typed text is a true prefix of the suggestion.
      this.ghostTyped.textContent = typed;
      this.ghostSuffix.textContent = matchedName.slice(typed.length);
    } else {
      this.ghostTyped.textContent = '';
      this.ghostSuffix.textContent = '';
    }
  }

  private renderTypeGrid(grid: HTMLElement): void {
    grid.innerHTML = '';
    this.typeButtons.clear();
    this.effectiveTypes().forEach(type => {
      const btn = document.createElement('button');
      btn.type = 'button';
      // Tour lock: the single scripted tile renders in the normal grey, not
      // the selected cyan — a locked choice needs no selection signal
      // (Titus).
      const showActive = type === this.selected && !this.opts.lockAll;
      btn.className = 'atlas-create-type-btn' + (showActive ? ' active' : '');
      btn.setAttribute('data-type', type);
      btn.title = typeName(type);
      btn.innerHTML = `
        <span class="material-symbols-outlined">${ELEMENT_ICONS[type]}</span>
        <span>${escapeText(typeName(type))}</span>
      `;
      btn.addEventListener('click', () => {
        this.setType(type);
        this.typeInput.value = typeName(type);
        this.updateGhost();
        // Hand focus straight back to the name input (Titus: picking
        // a category shouldn't cost a re-click before typing the name).
        this.nameInput.focus();
      });
      this.typeButtons.set(type, btn);
      grid.appendChild(btn);
    });

    // Charts-context: the dateless types stay VISIBLE but disabled — showing
    // the difference teaches it (Titus). They're created from the
    // elements sidebar, where undated is a normal state.
    if (this.opts.temporalContext) {
      const excluded = new Set(this.opts.excludeTypes ?? []);
      const dateless = CREATE_TYPES.filter(t => !excluded.has(t) && !TEMPORAL_TYPE_FIELDS[t]);
      for (const type of dateless) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.disabled = true;
        btn.className = 'atlas-create-type-btn atlas-create-type-btn-dateless';
        btn.setAttribute('data-type', type);
        btn.title = `${typeName(type)} has no date fields: create it from the elements sidebar`;
        btn.innerHTML = `
          <span class="material-symbols-outlined">${ELEMENT_ICONS[type]}</span>
          <span>${escapeText(typeName(type))}</span>
        `;
        grid.appendChild(btn);
      }
    }
  }
}

/**
 * Best-match a partial category string against the supplied candidate types.
 * Strategy: exact match → startsWith → includes → null.
 */
function matchCategory(input: string, candidates: ElementType[] = CREATE_TYPES): ElementType | null {
  const q = input.trim().toLowerCase();
  if (!q) return null;
  let exact: ElementType | null = null;
  let starts: ElementType | null = null;
  let contains: ElementType | null = null;
  for (const t of candidates) {
    // The world's word and the standard's both find the type.
    const names = [typeName(t).toLowerCase(), typeName(t, { world: null }).toLowerCase()];
    if (names.includes(q)) { exact = t; break; }
    if (!starts && names.some(n => n.startsWith(q))) starts = t;
    if (!contains && names.some(n => n.includes(q))) contains = t;
  }
  return exact ?? starts ?? contains;
}


