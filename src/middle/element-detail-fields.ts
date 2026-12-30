/**
 * Schema-driven field rendering for element-detail.
 *
 * Reads sections from `field-schema.ts` (SDK FIELD_SCHEMA + ELEMENT_SECTIONS).
 * Per-widget dispatch:
 *   - text-short / text-long / number → click value → popover edit (or inline,
 *     per `editor_settings.field_edit_mode`)
 *   - single-link → chip + pick button (opens picker modal)
 *   - multi-link → chips + add button
 *
 * Field click-vs-selection discrimination (mousedown + mouseup + selection
 * check) lives in `renderField`. Persistence helpers also live here:
 * `persistFieldPatch` + Map.image_url auto-detect of natural dims.
 *
 * Pure functions where possible; module-level `collapsedSections` Set tracks
 * collapsed schema sections across re-renders.
 */

import { tieFollows } from '../core/tie-line';
import { getState, patchSlice } from '../core/state';
import { handMarkForPinEdit } from '../core/layout-recipe';
import { loreFor } from '../core/parlor-room';
import { worldIsViewOnly } from '../core/view-only';
import { isKnownOf } from '../sync/known-of';
import { navigate, elementHash } from '../core/router';
import { getWritingLabels } from './writing-helpers';
import { CONTENT_ELEMENT_TYPES, type Element, type ElementType, type WorldMap } from '../core/types';
import { ElementCreateModal } from '../ui/element-create-modal';
import { typeName, aTypeName, theUnnamed, nameOrUnnamed } from '../core/type-words';
import { ELEMENT_ICONS, isExtensionField, isCustomEditableField } from '../core/constants';
import { humanizeFieldName } from '../core/field-name';
import { getActiveStore, patchElementsFrom } from '../core/active-store';
import { openFieldEditPopover } from '../ui/field-edit-popover';
import { openFieldEditInline } from '../ui/field-edit-inline';
import { AliasesEditModal } from '../ui/aliases-edit-modal';
import { toastManager } from '../ui/toast-manager';
import { showProblem } from '../ui/problem-fixes';
import type { FieldMeta, SectionLayout } from '../editor/field-schema';
import { isIntegerField } from '../editor/field-schema';
import { elementIndex } from '../core/strand';
import { storyForReaders } from './writing-workspace-markdown';
import { reportGesture } from '../ui/guide-note';
import { unitLabelFor } from '../core/world-units';
import { pickElement } from '../ui/element-picker-modal';
import { escapeText, installRowKeydownActivation } from '../core/dom-utils';
import { sameText } from '../core/same-text';
import { isOwn, noteOwnStory, sceneRecord } from '../core/scene-record';
import type { FolderStore } from '../store/folder-store';
import { focusArrival, elementPageHeading } from '../ui/focus-arrival';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../sync/sync-attach';
import { readImageDimsFromUrl, smallMapImageHint, IMAGELESS_MAP_SIZE } from '../ui/image-dims';
import { countSpatialOnMap, spatialPhrase, rescaleSketchOntoImage } from './map-attach-scale';
import { getEditorSettings } from '../registry/registry';
import { suggestionsForField, reservedValueHint } from '../core/taxonomy';
import { styleValueHint } from '../core/world-styles';
import { CALENDAR_WORD, resolveCalendarLens, type WorldCalendar } from '../core/calendar-lens';
import { formatStep, isMarkdownField, markdownToHtml, readOwHref } from '@onlyworlds/sdk';
import { fieldHint } from '../editor/field-hint';
import { parseTemporalValue } from '../visualization/timeline/temporal-fields';

/** Set of `${type}::${section}` keys currently collapsed. Module-level (survives re-render). */
const collapsedSections = new Set<string>();
/** The fold a key press folded, by element and section: its redraw gives it focus back. */
let sectionFocusAfterDraw: string | null = null;

// ====== Public API ======

export interface RenderSectionOpts {
  /** Render a × on each row that calls back with the field name (custom-fields section). */
  onRemoveField?: (fieldName: string) => void;
  /** Render the section shell even with zero fields (the custom section keeps its add-row visible). */
  allowEmpty?: boolean;
}

export function renderSection(section: SectionLayout, el: Element, alwaysExpanded: boolean, opts?: RenderSectionOpts): HTMLElement | null {
  if (section.fields.length === 0 && !opts?.allowEmpty) return null;

  const wrap = document.createElement('div');
  wrap.className = 'atlas-detail-section';
  // Stable hook for scroll/measure (the tour's scrollToSection, tests).
  wrap.dataset.section = section.name;

  const headerRow = document.createElement('div');
  headerRow.className = 'atlas-detail-section-header' + (alwaysExpanded ? ' no-toggle' : '');

  const titleSpan = document.createElement('span');
  titleSpan.textContent = section.name;
  headerRow.appendChild(titleSpan);

  const collapsedKey = `${el.type}::${section.name}`;
  const isCollapsed = !alwaysExpanded && collapsedSections.has(collapsedKey);

  if (!alwaysExpanded) {
    const chev = document.createElement('span');
    chev.className = 'material-symbols-outlined';
    // The glyph is drawn, never read: the fold's name is the section's alone.
    chev.setAttribute('aria-hidden', 'true');
    chev.textContent = isCollapsed ? 'expand_more' : 'expand_less';
    headerRow.appendChild(chev);
    // A fold a keyboard reaches: Tab, then Enter or Space; its name is the section's.
    headerRow.setAttribute('role', 'button');
    headerRow.tabIndex = 0;
    headerRow.setAttribute('aria-expanded', String(!isCollapsed));
    installRowKeydownActivation(headerRow);
    const focusKey = `${el.id}::${collapsedKey}`;
    headerRow.addEventListener('click', (e) => {
      if (collapsedSections.has(collapsedKey)) collapsedSections.delete(collapsedKey);
      else collapsedSections.add(collapsedKey);
      // The page redraws (now, or when a held press lands): after a key press
      // (detail 0) focus comes back to this fold; a mouse click leaves it be.
      sectionFocusAfterDraw = document.activeElement === headerRow && e.detail === 0 ? focusKey : null;
      // Re-emit data.elements with a new array reference so the detail subscriber re-fires.
      const data = getState().data;
      patchSlice('data', { elements: [...data.elements] });
    });
    if (sectionFocusAfterDraw === focusKey) {
      sectionFocusAfterDraw = null;
      queueMicrotask(() => {
        const a = document.activeElement;
        if (headerRow.isConnected && (!a || a === document.body || !a.isConnected)) headerRow.focus({ preventScroll: true });
      });
    }
  }
  wrap.appendChild(headerRow);

  if (!isCollapsed) {
    const body = document.createElement('div');
    body.className = 'atlas-detail-section-body';
    section.fields.forEach(meta => {
      const row = renderField(meta, el);
      if (opts?.onRemoveField) {
        row.classList.add('atlas-field-removable');
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'atlas-field-remove';
        // It removes the field and its value: one name for the mouse and the
        // screen reader, the × only drawn.
        rm.title = removeFieldName(meta.name);
        rm.setAttribute('aria-label', rm.title);
        rm.innerHTML = '<span aria-hidden="true">×</span>';
        rm.addEventListener('click', (e) => {
          e.stopPropagation();
          opts.onRemoveField!(meta.name);
        });
        row.appendChild(rm);
      }
      body.appendChild(row);
    });
    wrap.appendChild(body);
  }
  return wrap;
}

// ====== Field rendering ======

function renderField(meta: FieldMeta, el: Element): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-field';
  wrap.dataset.field = meta.name;
  // A view-only world reads (conv. 149): no click-to-edit, picker, × or
  // placeholder glyph, since the store refuses every write there.
  // keel's stub reads the same way in any world (conv. 155, I5).
  const readOnly = worldIsViewOnly() || isKnownOf(el);
  if (readOnly) wrap.classList.add('atlas-field-readonly');

  // T-E1: sparse elements read as a wall of placeholder rows, so an
  // empty row's label sits a step quieter, by colour (F-43). Hover restores it
  // (see atlas.css .atlas-field-empty-row).
  const rowRaw = (el as Record<string, unknown>)[meta.name];
  const rowEmpty = Array.isArray(rowRaw) ? rowRaw.length === 0 : !formatValue(rowRaw);
  if (rowEmpty) wrap.classList.add('atlas-field-empty-row');
  // Link-field candidate awareness: an empty link field whose target
  // type has ZERO elements in the world is marked apart (there is nothing to
  // pick — clicking it offers creation instead); an empty link field WITH
  // candidates keeps the brighter baseline so "there's something to connect
  // here" is visible at a glance.
  if (rowEmpty && (meta.widget === 'single-link' || meta.widget === 'multi-link')
      && candidateCountFor(el, meta.target) === 0) {
    wrap.classList.add('atlas-field-link-none');
  }

  const label = document.createElement('div');
  label.className = 'atlas-field-label';
  // The standard's own sentence for the field (fieldHint: the SDK's fieldDescription), shown
  // as a tooltip on label hover; none for a field the standard does not define.
  const description = fieldHint(el.type, meta.name);
  if (description) label.title = description;
  // Custom fields have no SDK description; the tooltip discloses the real
  // stored key (labels hide the x_ prefix — D9).
  else if (isExtensionField(meta.name)) label.title = `Custom field · stored as ${meta.name}`;
  const labelText = document.createElement('span');
  labelText.textContent = humanizeFieldName(meta.name);
  label.appendChild(labelText);
  if (meta.required) {
    const req = document.createElement('span');
    req.className = 'field-required';
    req.textContent = '*';
    label.appendChild(req);
  }
  // Reserved-value awareness (D9b): a quiet cyan mark when this taxonomy
  // value carries atlas semantics (writing tier / knowledge / page / circle).
  const reserved = reservedValueHint(el, meta.name);
  if (reserved) {
    const mark = document.createElement('span');
    mark.className = 'material-symbols-outlined atlas-field-reserved-hint';
    mark.textContent = 'auto_awesome';
    mark.title = reserved;
    label.appendChild(mark);
  }
  // World-style awareness: the same quiet mark, as a swatch, when a
  // taxonomy value carries a colour in `.atlas/styles.json` (the kinds the
  // zone panel coloured light up here too, and for any type a rule names).
  if (meta.name === 'supertype' || meta.name === 'subtype') {
    const styled = styleValueHint(getState().styles.rules, el, meta.name);
    if (styled) {
      const dot = document.createElement('span');
      dot.className = 'atlas-field-style-swatch';
      dot.style.background = styled.color;
      dot.title = styled.title;
      label.appendChild(dot);
    }
  }
  // Clicking the label triggers the same edit affordance as clicking the
  // value — opens the popover for text/number, opens the picker for links.
  // The actual click handlers live on the value/pick button below; we just
  // forward the click here.
  if (!readOnly) label.classList.add('atlas-field-label-clickable');
  if (!readOnly) label.addEventListener('click', (e) => {
    // Don't double-fire if user clicked the value (would bubble up otherwise).
    if ((e.target as HTMLElement).closest('.atlas-field-value, .atlas-link-pick, .atlas-link-chip, .atlas-aliases-display')) return;
    // Forward to whichever affordance lives in this row.
    const target = wrap.querySelector<HTMLElement>(
      '.atlas-field-value, .atlas-link-pick, .atlas-aliases-display'
    );
    target?.click();
  });
  wrap.appendChild(label);

  if (meta.widget === 'single-link') {
    wrap.appendChild(renderSingleLink(meta, el, readOnly));
    return wrap;
  }
  if (meta.widget === 'multi-link') {
    wrap.appendChild(renderMultiLink(meta, el, readOnly));
    return wrap;
  }
  if (meta.name === 'atlas_aliases') {
    // Custom widget — chip strip + dedicated modal (one row per alias).
    // The CSV-in-a-text-input approach was unintuitive (Titus feedback).
    wrap.appendChild(renderAliasesRow(el, readOnly));
    return wrap;
  }

  const raw = (el as Record<string, unknown>)[meta.name];
  // A structured (object or array) value in a scalar field, written by
  // another tool or a hand edit: show it read-only. Seeding an editor with
  // String(raw) would overwrite it with "[object Object]" on the next save
  // (custom fields have the same guard).
  if (raw !== null && typeof raw === 'object') {
    const pre = document.createElement('pre');
    pre.className = 'atlas-custom-structured-value atlas-field-structured';
    let text: string;
    try { text = JSON.stringify(raw, null, 2); } catch { text = String(raw); }
    pre.textContent = text;
    pre.title = 'Structured data written by another tool. Atlas shows it read-only so it cannot be damaged here.';
    label.classList.remove('atlas-field-label-clickable');
    wrap.appendChild(pre);
    return wrap;
  }
  const valueText = formatValue(raw);
  const isEmpty = !valueText;
  const valueEl = document.createElement('div');
  valueEl.className = 'atlas-field-value' + (isEmpty ? ' empty' : '');
  if (isEmpty && !readOnly) {
    // Widget-aware empty placeholder via CSS ::before (see atlas.css). Number
    // shows '#', text fields show a thin line. Avoids putting the placeholder
    // glyph in textContent so copy/select doesn't pick up sentinel chars.
    valueEl.dataset.widget = meta.widget;
  }
  // The standard's text fields draw their Markdown (a text field MAY hold
  // CommonMark): the value is content, not a button, and the field's label
  // is the door to its editor. The editor still takes the text as written.
  const drawn = isMarkdownField(el.type, meta.name) && (raw === undefined || raw === null || typeof raw === 'string');
  if (drawn && !isEmpty && typeof raw === 'string') {
    valueEl.classList.add('atlas-field-value-drawn');
    // A story is drawn as every story reader reads it (conv. 198): a scene saved
    // before 1.125.34 reads as its sidecar written now. The editor still opens on `raw`.
    const shown = meta.name === 'story' ? storyForReaders(raw, (el as Record<string, unknown>).atlas_richtext_json) : raw;
    valueEl.innerHTML = markdownToHtml(shown, { breaks: true, owLink: drawElementLink });
  } else {
    valueEl.textContent = valueText;
  }
  // World units (#149): the label rides a data attribute and CSS prints it,
  // so the value's text stays the bare number the editor and copy use.
  const unit = meta.widget === 'number' ? unitLabelFor(el.type, meta.name, getState().active?.meta) : '';
  if (unit) valueEl.dataset.unit = unit;
  // Selection-vs-click discriminator: if the user is dragging to select
  // text, suppress the editor open. mousedown records start coords; on
  // mouseup we check whether the cursor moved (drag = selection intent)
  // or whether a non-empty selection now exists. The click handler then
  // gates on a flag set by mouseup. Fixes the bug where text selection
  // (especially left→right) opened the modal instead of leaving the user
  // with their highlight.
  if (readOnly) return withCalendarDate(wrap, valueEl, meta, raw, isEmpty);
  if (drawn) {
    // The door is the label: a button named for the press, reached by Tab,
    // pressed once per key press; its press opens the editor through the
    // value (the label's forward, below). The value's links are tab stops
    // of their own, and its content reads as content.
    label.setAttribute('role', 'button');
    label.tabIndex = 0;
    label.setAttribute('aria-label', `Edit ${humanizeFieldName(meta.name)}`);
    installRowKeydownActivation(label);
  } else {
    // A keyboard opens the editor too: Tab reaches the value, Enter or Space
    // presses it (the click below, where a keyboard leaves no selection).
    valueEl.setAttribute('role', 'button');
    valueEl.tabIndex = 0;
    // The name says the field, the value (a long one cut short) with its unit, and the press.
    // Line breaks read as spaces; a value that ends its own sentence gets no second stop.
    const trimmed = valueText.replace(/\s+/g, ' ').trim();
    const spoken = trimmed.length > 80 ? `${trimmed.slice(0, 80).trimEnd()}…` : trimmed;
    const said = spoken ? `${spoken}${unit ? ` ${unit}` : ''}` : 'empty';
    valueEl.setAttribute('aria-label', `${humanizeFieldName(meta.name)}: ${said}${/[.…!?]$/.test(said) ? '' : '.'} Press to edit`);
    installRowKeydownActivation(valueEl);
  }
  // The field's door, where focus goes back after an edit.
  const door = drawn ? label : valueEl;
  let mouseDownAt: { x: number; y: number } | null = null;
  let suppressNextClick = false;
  valueEl.addEventListener('mousedown', (e) => {
    mouseDownAt = { x: e.clientX, y: e.clientY };
    suppressNextClick = false;
  });
  valueEl.addEventListener('mouseup', (e) => {
    if (!mouseDownAt) return;
    const dx = Math.abs(e.clientX - mouseDownAt.x);
    const dy = Math.abs(e.clientY - mouseDownAt.y);
    mouseDownAt = null;
    // 4px tolerance — accounts for tiny jitter on intended clicks while
    // catching deliberate drag-selection. Also check actual selection
    // state in case mouseup landed inside the same px (rapid swipe).
    const dragged = dx > 4 || dy > 4;
    const sel = window.getSelection();
    const hasSelectionInValue = !!sel && sel.toString().length > 0
      && valueEl.contains(sel.anchorNode) && valueEl.contains(sel.focusNode);
    if (dragged || hasSelectionInValue) {
      suppressNextClick = true;
    }
  });
  valueEl.addEventListener('click', (e) => {
    // A press on a drawn link does what the link does, never the editor: an
    // element's link opens that element here (a modified press is the
    // browser's, a new tab of the same address); a web link opens its page.
    const link = (e.target as HTMLElement).closest?.('a');
    if (link && valueEl.contains(link)) {
      suppressNextClick = false;
      if (link.classList.contains('atlas-element-chip') && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) {
        e.preventDefault();
        openDrawnElementLink(link, e.detail === 0);
      }
      return;
    }
    // A key press (or the label's forwarded press) is no drag: it opens the
    // editor whatever text is selected; the guards below are for a mouse's own
    // click after a selection. Such a click has detail 0, a mouse's 1 or more.
    const fromKey = e.detail === 0;
    if (fromKey) suppressNextClick = false;
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    // Double-gate: even if the mouseup discriminator missed (mouseup outside
    // valueEl during a drag, browser timing quirks, etc.), bail if there's
    // ANY active text selection inside or overlapping valueEl at click time.
    // Without this, asymmetric drag directions can leak past the mouseup gate.
    const sel = window.getSelection();
    if (!fromKey && sel && sel.toString().length > 0) {
      const anchorIn = sel.anchorNode && valueEl.contains(sel.anchorNode);
      const focusIn = sel.focusNode && valueEl.contains(sel.focusNode);
      if (anchorIn || focusIn) return;
    }
    // Resolve dispatch mode from registry editor settings.
    // Default is 'modal' (back-compat with everything that shipped before).
    const editorSettings = getEditorSettings(getState().registry);
    const mode = editorSettings.field_edit_mode;
    const initialValue = raw === undefined || raw === null ? '' : String(raw);
    const editWidget = meta.widget === 'number' ? 'number' : (meta.widget === 'text-long' ? 'text-long' : 'text-short');
    // A standard integer field takes a whole number only: OnlyWorlds would store 2.5 as 2 and the copies would differ.
    const whole = editWidget === 'number' && isIntegerField(el.type, meta.name);
    if (mode === 'inline-single') {
      openFieldEditInline({
        anchor: valueEl,
        focusBack: door,
        value: initialValue,
        widget: editWidget,
        whole,
        mode: 'single',
        onSave: async (nextValue) => {
          await saveKeepingFocus(wrap, meta.name, () => persistFieldPatch(el, meta.name, nextValue));
        },
      });
      return;
    }
    if (mode === 'inline-multi') {
      openFieldEditInline({
        anchor: valueEl,
        focusBack: door,
        value: initialValue,
        widget: editWidget,
        whole,
        mode: 'multi',
        onSave: async (nextValue) => {
          await saveKeepingFocus(wrap, meta.name, () => persistFieldPatch(el, meta.name, nextValue));
        },
      });
      return;
    }
    // mode === 'modal' (default)
    const suggestions = suggestionsForField(el, meta.name);
    const fieldDesc = fieldHint(el.type, meta.name);
    openFieldEditPopover({
      anchor: valueEl,
      focusBack: door,
      label: humanizeFieldName(meta.name) + (unit ? ` (${unit})` : ''),
      ...(fieldDesc ? { description: fieldDesc } : {}),
      value: initialValue,
      widget: editWidget,
      whole,
      ...(suggestions ? { suggestions } : {}),
      onSave: async (nextValue) => {
        await saveKeepingFocus(wrap, meta.name, () => persistFieldPatch(el, meta.name, nextValue));
      },
    });
  });
  return withCalendarDate(wrap, valueEl, meta, raw, isEmpty);
}

/**
 * A date with a calendar: the number stays the editable value; the
 * calendar's reading sits under it, read-only, in the same column. Outside
 * the value element, so editing and copying the number never touch it.
 */
function withCalendarDate(wrap: HTMLElement, valueEl: HTMLElement, meta: FieldMeta, raw: unknown, isEmpty: boolean): HTMLElement {
  const lens = isSchemaDateField(meta) && !isEmpty ? activeCalendarLens() : null;
  const dateText = calendarDateText(meta, raw, lens);
  if (lens && dateText) {
    const col = document.createElement('div');
    col.className = 'atlas-field-value-col';
    col.appendChild(valueEl);
    const dateEl = document.createElement('div');
    dateEl.className = 'atlas-row-meta atlas-field-calendar-date';
    dateEl.setAttribute('data-role', 'calendar-date');
    dateEl.textContent = dateText;
    dateEl.title = `Calendar: ${nameOrUnnamed(lens, { word: CALENDAR_WORD })}. The stored number does not change.`;
    col.appendChild(dateEl);
    wrap.appendChild(col);
    return wrap;
  }
  wrap.appendChild(valueEl);
  return wrap;
}

/**
 * Render the atlas_aliases row: a chip strip showing each alias, plus an
 * inline edit button that opens the dedicated AliasesEditModal. Clicking
 * anywhere on the empty value also opens the modal (matches the rest of
 * the row-click affordances in element-detail).
 */
function renderAliasesRow(el: Element, readOnly: boolean): HTMLElement {
  const row = document.createElement('div');
  row.className = 'atlas-aliases-display';

  const aliases: string[] = Array.isArray(el.atlas_aliases)
    ? el.atlas_aliases.filter((s): s is string => typeof s === 'string' && s.length > 0)
    : [];

  const openModal = (): void => {
    new AliasesEditModal({
      elementName: nameOrUnnamed(el),
      current: aliases,
      onSave: async (next) => {
        await persistFieldPatch(el, 'atlas_aliases', next.length === 0 ? null : next);
      },
    }).open();
  };

  if (aliases.length === 0) {
    if (readOnly) return row;
    const empty = document.createElement('span');
    empty.className = 'atlas-aliases-display-empty';
    empty.textContent = 'Add aliases…';
    row.appendChild(empty);
  } else {
    for (const alias of aliases) {
      const chip = document.createElement('span');
      chip.className = 'atlas-aliases-display-chip';
      chip.textContent = alias;
      row.appendChild(chip);
    }
  }

  // Whole-row click opens the modal — matches the row-click affordance of
  // every other field in element-detail. No separate edit button needed.
  if (!readOnly) {
    row.addEventListener('click', openModal);
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    const label = humanizeFieldName('atlas_aliases');
    // One name: the title says the same words, so a screen reader hears it once.
    row.setAttribute('aria-label', aliases.length === 0 ? `${label}: none. Press to add` : `${label}: ${aliases.join(', ')}. Press to edit`);
    row.title = row.getAttribute('aria-label')!;
    installRowKeydownActivation(row);
  }

  return row;
}

/** Elements of `target` type available to link (self excluded). null = the
 *  field has no declared target (generic link) — candidate logic doesn't apply.
 *  Counted from what the picker this field opens offers (`loreFor`, 1.101's G4). */
function candidateCountFor(el: Element, target: ElementType | undefined): number | null {
  if (!target) return null;
  let n = 0;
  for (const e of loreFor(el)) {
    if (e.type === target && e.id !== el.id) n++;
  }
  return n;
}

/** Types the create modal can actually offer (zones/pins/markers are
 *  map-made) — gates the create-from-link-field flow. */
const LINK_CREATABLE = new Set<ElementType>([...CONTENT_ELEMENT_TYPES, 'map']);

/**
 * Create-from-link-field: a zero-candidate link field's click opens the
 * create modal LOCKED to the target type; the new element auto-links into the
 * field, and the user stays on this element (no navigation jump).
 */
function openCreateForLink(el: Element, meta: FieldMeta, existingIds: string[]): void {
  const target = meta.target!;
  const label = typeName(target);
  new ElementCreateModal(toastManager, {
    initialType: target,
    excludeTypes: [...LINK_CREATABLE].filter(t => t !== target),
    suppressNavigate: true,
    title: `New ${label} · ${humanizeFieldName(meta.name)}`,
    // The link it writes is the gesture (a Location here reports placed), never the create.
    reportsOwnGesture: true,
    afterCreate: (id, type) => {
      if (type !== target) return; // grid is locked, but never link off-target
      const value = meta.widget === 'multi-link' ? [...existingIds, id] : id;
      void persistFieldPatch(el, meta.name, value).catch(() => { /* toasted in persist */ });
    },
  }).open();
}

function renderSingleLink(meta: FieldMeta, el: Element, readOnly: boolean): HTMLElement {
  const row = document.createElement('div');
  row.className = 'atlas-link-row';
  // A single link another tool wrote as `{id, name}` (or a one-item list)
  // reads as its id, not "[object Object]".
  const rawValue = (el as Record<string, unknown>)[meta.name];
  const raw = typeof rawValue === 'string' ? rawValue : (linkIdsOf(rawValue)[0] ?? null);
  const candidates = candidateCountFor(el, meta.target);
  const offerCreate = !raw && candidates === 0 && !!meta.target && LINK_CREATABLE.has(meta.target);

  if (raw) {
    row.appendChild(buildLinkChip(String(raw), meta, readOnly ? null : async () => {
      // Use `null`, not `undefined`. undefined gets dropped by JSON.stringify
      // at disk-write AND by the adapter's wire serializer, so the PATCH
      // body omits the field and the server keeps its old value. See
      // sync-engine.fieldClear.test.ts. Convention #21.
      await persistFieldPatch(el, meta.name, null);
    }));
  } else {
    row.classList.add('atlas-link-row-empty');
  }
  if (readOnly) return row;

  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.className = 'atlas-icon-btn-sm atlas-link-pick';
  if (!raw) pickBtn.classList.add('atlas-link-pick-empty');
  // Candidate-aware affordance: candidates exist → the pick icon lifts
  // a notch ("there's something to connect"); none exist → the click CREATES.
  if (!raw && candidates != null && candidates > 0) pickBtn.classList.add('atlas-link-pick-ready');
  pickBtn.title = raw ? 'Change link'
    : offerCreate ? `No ${typeName(meta.target!, { many: true })} yet: create one`
    : `Pick ${meta.target ? aTypeName(meta.target) : 'a link'}`;
  // ALWAYS show the type-specific icon so users see at a glance what kind of
  // element this field links to — even before any link exists. Empty state
  // still uses the `atlas-link-pick-empty` class for muted styling (was a
  // generic `+` before, which hid which category the field targeted).
  pickBtn.innerHTML = `<span class="material-symbols-outlined">${pickIconFor(meta.target)}</span>`;
  const runPick = async (): Promise<void> => {
    if (offerCreate) { openCreateForLink(el, meta, []); return; }
    // Exclude the current element itself and any value already linked here.
    // Self-linking is never meaningful — a Character pointing at itself via
    // `friends`, a Location pointing at itself via `parent_location_id`, etc.
    const exclude = new Set<string>();
    exclude.add(el.id);
    if (raw) exclude.add(String(raw));
    const picked = await pickElement({
      restrictToType: meta.target,
      source: el,
      excludeIds: [...exclude],
      title: `Pick ${meta.target ? aTypeName(meta.target) : 'a link'} for ${humanizeFieldName(meta.name)}`,
    });
    if (!picked) return;
    await persistFieldPatch(el, meta.name, picked.id);
  };
  pickBtn.addEventListener('click', (e) => { e.stopPropagation(); void runPick(); });
  row.appendChild(pickBtn);
  // Empty link field: clicking anywhere in the row body opens the picker, not
  // only the icon (Titus — "link into empty fields by clicking the
  // body"). The button stops propagation so it never double-fires.
  if (!raw) {
    row.classList.add('atlas-link-row-clickable');
    row.addEventListener('click', () => { void runPick(); });
  }
  return row;
}

function renderMultiLink(meta: FieldMeta, el: Element, readOnly: boolean): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-link-row';

  const raw = (el as Record<string, unknown>)[meta.name];
  // Read the link list the way other writers store it: a bare id string
  // or expanded `{id, name}` objects used to render empty or as
  // "[object Object]", and the next add/remove persisted THAT over the real
  // links. Normalised to ids here, so an edit writes the schema's shape with
  // every existing link kept.
  const ids: string[] = linkIdsOf(raw);
  const candidates = candidateCountFor(el, meta.target);
  // Every candidate already linked still means "nothing left to pick" — but
  // only the fully-empty zero-candidate field reads as the create affordance.
  const offerCreate = ids.length === 0 && candidates === 0 && !!meta.target && LINK_CREATABLE.has(meta.target);

  ids.forEach(id => {
    wrap.appendChild(buildLinkChip(id, meta, readOnly ? null : async () => {
      const next = ids.filter(x => x !== id);
      await persistFieldPatch(el, meta.name, next);
    }));
  });

  if (ids.length === 0) wrap.classList.add('atlas-link-row-empty');
  if (readOnly) return wrap;
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'atlas-icon-btn-sm atlas-link-pick';
  if (ids.length === 0) addBtn.classList.add('atlas-link-pick-empty');
  if (ids.length === 0 && candidates != null && candidates > 0) addBtn.classList.add('atlas-link-pick-ready');
  addBtn.title = offerCreate ? `No ${typeName(meta.target!, { many: true })} yet: create one`
    : ids.length === 0 ? `Pick ${meta.target ? aTypeName(meta.target) : 'a link'}` : `Add another ${meta.target ? typeName(meta.target) : 'link'}`;
  // Always show the type-specific icon so users see WHICH category this
  // multi-link field targets at a glance. `margin-left: auto` keeps the
  // button anchored right past any existing chips.
  addBtn.innerHTML = `<span class="material-symbols-outlined">${pickIconFor(meta.target)}</span>`;
  const runAdd = async (): Promise<void> => {
    if (offerCreate) { openCreateForLink(el, meta, ids); return; }
    // Exclude the current element + everything already in the list. Same
    // self-link rule as renderSingleLink — A Character's `friends` shouldn't
    // include the character itself.
    const picked = await pickElement({
      restrictToType: meta.target,
      source: el,
      excludeIds: [el.id, ...ids],
      title: `Add ${meta.target ? aTypeName(meta.target) : 'a link'} to ${humanizeFieldName(meta.name)}`,
    });
    if (!picked) return;
    const next = [...ids, picked.id];
    await persistFieldPatch(el, meta.name, next);
  };
  addBtn.addEventListener('click', (e) => { e.stopPropagation(); void runAdd(); });
  wrap.appendChild(addBtn);
  // Empty multi-link: clicking the row body opens the picker too (Titus's
  // ask). Only when empty — once chips exist, row clicks belong to them.
  if (ids.length === 0) {
    wrap.classList.add('atlas-link-row-clickable');
    wrap.addEventListener('click', () => { void runAdd(); });
  }
  return wrap;
}

/**
 * A chip's name as the link that opens its element: Tab reaches it, Enter or
 * Space presses it (the chip's own click handler acts). A link, not a button:
 * it goes to a page, and its text stays selectable like any other content.
 * Shared by the link fields and the "Referenced by" chips.
 */
export function markChipLink(chip: HTMLElement, name: HTMLElement): void {
  name.classList.add('atlas-link-chip-name');
  name.setAttribute('role', 'link');
  name.tabIndex = 0;
  installRowKeydownActivation(chip, '[role="link"]');
}

/** `onRemove` null = no × (a view-only world, conv. 149). */
function buildLinkChip(id: string, meta: FieldMeta, onRemove: (() => void | Promise<void>) | null): HTMLElement {
  const linked = getState().data.elements.find(e => e.id === id);
  const chip = document.createElement('span');
  chip.className = 'atlas-link-chip' + (linked ? '' : ' atlas-link-chip-unresolved');

  const name = document.createElement('span');
  if (linked) {
    // A missing or blank name as its remove says it, so the link is never nameless.
    name.textContent = nameOrUnnamed(linked, { start: true });
    chip.title = `${typeName(linked.type, { supertype: linked.supertype })} · id ${id}`;
  } else {
    name.textContent = id;
    chip.title = `No ${meta.target ? typeName(meta.target) : 'element'} with this id in this world`;
  }
  chip.appendChild(name);
  // The name opens the linked element: a link a keyboard reaches (the chip
  // holds the remove button, so the name is the control, not the chip).
  if (linked) markChipLink(chip, name);

  chip.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).dataset.remove) return;
    const worldId = getState().active?.worldId;
    if (linked && worldId) {
      patchSlice('ui', { ...getState().ui, selectedElementId: linked.id });
      navigate(elementHash(worldId, linked.id));
      // A key press's control went with the old page: focus lands on the new one's name.
      if (e.detail === 0) focusArrival(elementPageHeading(linked.id));
    }
  });
  if (!onRemove) return chip;

  // A button, so a keyboard can remove a link; the glyph in its own span (icons are hidden from assistive tech).
  const rm = document.createElement('button');
  rm.type = 'button';
  rm.className = 'atlas-link-chip-remove';
  rm.dataset.remove = '1';
  rm.setAttribute('aria-label', linked
    ? `Remove ${linked.name?.trim() || theUnnamed(linked.type, { supertype: linked.supertype })}`
    : 'Remove this link');
  const glyph = document.createElement('span');
  glyph.className = 'material-symbols-outlined';
  glyph.textContent = 'close';
  rm.appendChild(glyph);
  rm.addEventListener('click', (e) => {
    e.stopPropagation();
    // The field redraws without this chip: focus goes to the remove mark now in
    // its place (or the one before), else the field's pick button, never the page.
    const hadFocus = document.activeElement === rm;
    const removesIn = (): HTMLElement[] => /^[\w-]+$/.test(meta.name)
      ? [...document.querySelectorAll<HTMLElement>(`[data-field="${meta.name}"] .atlas-link-chip-remove`)]
      : [];
    const at = removesIn().indexOf(rm);
    void Promise.resolve(onRemove()).finally(() => {
      if (!hadFocus || at < 0) return;
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        const left = removesIn();
        (left[Math.min(at, left.length - 1)]
          ?? document.querySelector<HTMLElement>(`[data-field="${meta.name}"] .atlas-link-pick`))?.focus({ preventScroll: true });
      });
    });
  });
  chip.appendChild(rm);

  return chip;
}

// ====== Persistence ======

/**
 * Said when an edit lands while no world store is open (a world closing under
 * the page). Shared by the element page's writers.
 */
export const WORLD_NOT_OPEN = 'This world is not open. Open it from the sidebar, then try again.';

/**
 * The latest save started per element field: "Retry now" on a failed
 * save runs only while no later save of that field has started, so it never
 * writes an older value over a newer one.
 */
const latestFieldSave = new Map<string, number>();
let fieldSaveSeq = 0;

/**
 * A save redraws the page and removes the value that held focus: focus goes to
 * the field's new value, so a keyboard user keeps their place. Only when focus
 * was on the old value and nothing else took it meanwhile.
 */
async function saveKeepingFocus(row: HTMLElement, fieldName: string, save: () => Promise<void>): Promise<void> {
  // In the field's row: its door (the value, or the label of a drawn field) or an inline editor in the value.
  const had = !!document.activeElement && row.contains(document.activeElement);
  await save();
  if (!had || row.isConnected || !/^[\w-]+$/.test(fieldName)) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  const field = `[data-field="${fieldName}"]`;
  document.querySelector<HTMLElement>(`${field} .atlas-field-value[role="button"], ${field} .atlas-field-label[role="button"]`)?.focus({ preventScroll: true });
}

/** An element's link drawn in a field's text: the element by id in this world, the writer's label (the label law), else the label as text. */
export function drawElementLink(address: string, labelHtml: string): string | null {
  const index = elementIndex(getState().data.elements);
  const link = readOwHref(address, id => index.has(id));
  const worldId = getState().active?.worldId;
  if (!link || link.heldId === null || !worldId) return null;
  const target = index.get(link.heldId);
  if (!target) return null;
  return `<a class="atlas-element-chip" href="${escapeText(elementHash(worldId, target.id))}" data-id="${escapeText(target.id)}" data-type="${escapeText(target.type)}">${labelHtml}</a>`;
}

/** A press on an element's link in a field's text: that element, here (a key press puts focus on its page's name). */
export function openDrawnElementLink(link: HTMLElement, fromKey: boolean): void {
  const id = link.dataset.id;
  const worldId = getState().active?.worldId;
  if (!id || !worldId) return;
  patchSlice('ui', { ...getState().ui, selectedElementId: id });
  navigate(elementHash(worldId, id));
  if (fromKey) focusArrival(elementPageHeading(id));
}

/**
 * A Narrative's story from its page: written over the text the field was opened with or one this session wrote, never
 * over somebody else's (the writing room's rule, `core/scene-record.ts`). False where another stands there.
 */
async function writeStory(store: FolderStore, el: Element, was: unknown, patch: Partial<Element>): Promise<boolean> {
  const worldId = getState().active?.worldId ?? '';
  let mayWrite: boolean | null = null;
  await store.updateElementWith(el.id, now => {
    mayWrite = sameText(now.story, was) || sameText(now.story, patch.story) || isOwn(sceneRecord(worldId, el.id), now.story);
    return mayWrite ? patch : null;
  });
  // Gone, or not to be written: the store's own refusal.
  if (mayWrite === null) await store.updateElement(el.id, patch);
  if (mayWrite === false) return false;
  noteOwnStory(worldId, el.id, patch.story);
  return true;
}

export async function persistFieldPatch(el: Element, fieldName: string, nextValue: unknown): Promise<void> {
  const saveKey = `${el.id}|${fieldName}`;
  const seq = ++fieldSaveSeq;
  latestFieldSave.set(saveKey, seq);
  const store = getActiveStore();
  if (!store) {
    toastManager.error(WORLD_NOT_OPEN);
    return;
  }
  // Never persist Infinity or NaN: JSON writes both as null, which clears the
  // field (and deletes a custom one). The editors refuse them first; this is
  // the backstop.
  if (typeof nextValue === 'number' && !Number.isFinite(nextValue)) return;
  // atlas_aliases edit comes in as a CSV string from the popover; parse to
  // string[] before persisting so the on-disk shape matches the type contract.
  let valueToPersist: unknown = nextValue;
  if (fieldName === 'atlas_aliases') {
    if (typeof nextValue === 'string') {
      const parts = nextValue
        .split(',')
        .map(s => s.trim())
        .filter(s => s.length > 0);
      valueToPersist = parts.length === 0 ? null : parts;
    } else if (Array.isArray(nextValue)) {
      valueToPersist = nextValue;
    } else {
      valueToPersist = null;
    }
  } else if (isCustomEditableField(fieldName)) {
    // Custom fields (D9): the editor hands back strings; preserve the value's
    // existing on-disk type so a synced/imported number stays a number, a
    // boolean stays a boolean, an array round-trips through the CSV display.
    // `null` passes through untouched — it's the field's delete tombstone
    // (keel keeps null-valued extension keys; probed 2026-07-12).
    const prev = (el as Record<string, unknown>)[fieldName];
    if (nextValue !== null && typeof nextValue === 'string') {
      if (Array.isArray(prev)) {
        valueToPersist = nextValue.split(',').map(s => s.trim()).filter(s => s.length > 0);
      } else if (typeof prev === 'boolean' && (nextValue === 'true' || nextValue === 'false')) {
        valueToPersist = nextValue === 'true';
      } else if (typeof prev === 'number' && nextValue.trim() !== '' && !Number.isNaN(Number(nextValue))) {
        valueToPersist = Number(nextValue);
      }
    }
  }
  // The field before this commit, read before the write: a move or a changed year is
  // never read by the guide as the link or the date that made a web (conv. 182).
  const was = (el as Record<string, unknown>)[fieldName];
  // A Pin's point or Map typed here is a hand move: on a layout map it carries the mark (map-space rule 10).
  const hand = handMarkForPinEdit(el, fieldName, was, valueToPersist,
    (id) => getState().data.elements.find((e) => e.id === id && e.type === 'map') as { x_layout?: unknown } | undefined);
  try {
    // A tie's word stands in its name too (`core/tie-line.ts`).
    const follows = fieldName === 'subtype' ? tieFollows(el, { subtype: valueToPersist }, getState().data.elements) : {};
    const patch = { [fieldName]: valueToPersist, ...hand, ...follows } as Partial<Element>;
    if (fieldName !== 'story') await store.updateElement(el.id, patch);
    else if (!(await writeStory(store, el, was, patch))) {
      patchElementsFrom(store, await store.listElements());
      const typed = typeof valueToPersist === 'string' ? valueToPersist : '';
      toastManager.show('Somebody changed this story meanwhile, so yours was not saved. You see their text.', 'info', 0, {
        actions: [{ label: 'Copy my text', run: () => { navigator.clipboard.writeText(typed).catch(() => toastManager.error('The text could not be copied.')); } }],
      });
      return;
    }
    // The world switched during the write: the guide, the push and the map's image read below all
    // act on the world on screen, which is another one now.
    if (!patchElementsFrom(store, await store.listElements())) return;
    // Local write succeeded — schedule a debounced push. No-op for local-only.
    requestPushIfLinked();

    // The guide's gestures. This function is GESTURE-ONLY: every caller is a
    // field-widget commit in this file (a link field's create included); never
    // call it from sync, import or derive paths, or the notes would speak for them.
    if (el.type === 'character' && fieldName === 'location') {
      reportGesture({ kind: 'location-set', character: el.id }, { was });
    } else if (el.type === 'event' && fieldName === 'start_date') {
      reportGesture({ kind: 'date-set', event: el.id }, { was });
    }

    // Map.image_url auto-detect (DESIGN_MAPS.md §4):
    // when a Map element's image_url changes to a non-empty value, fetch
    // the image's natural dims and update the map's width/height so the
    // canvas matches the new image. Without this, the stored dims stay
    // pinned to whatever the prior image was (or the 2000-default), and
    // pins end up off-image when image dimensions change.
    if (el.type === 'map' && fieldName === 'image_url' && typeof nextValue === 'string' && nextValue.trim()) {
      // Blank-canvas → image via the URL field: the write is already
      // committed (field popovers save-then-notify), so no veto here — the
      // sketch's pins/zone points scale onto the image once the URL's dims
      // decode (DESIGN_MAPS.md §4.2; the local-image row, which CAN veto
      // pre-write, confirms first). `el` is the pre-edit snapshot, so its
      // empty image fields + old dims are exactly the blank-canvas state.
      const prior = el as WorldMap;
      const wasImageless = !prior.image_url && !prior.image_media_id;
      const fromDims = wasImageless
        ? {
            w: typeof prior.width === 'number' && prior.width > 0 ? prior.width : IMAGELESS_MAP_SIZE,
            h: typeof prior.height === 'number' && prior.height > 0 ? prior.height : IMAGELESS_MAP_SIZE,
          }
        : null;
      void autoUpdateMapDims(el.id, nextValue.trim(), fromDims);
    }
  } catch (err) {
    console.error('[element-detail] update failed:', err);
    // This toast is the one: the field popover sees the error as shown
    // and stays quiet. Callers still get the rejection.
    showProblem(err, {
      doing: 'saving this field',
      retry: () => {
        if (latestFieldSave.get(saveKey) !== seq) return;
        void persistFieldPatch(el, fieldName, nextValue).catch(() => { /* toasted in persist */ });
      },
    });
    throw err;
  }
}

/**
 * Fire-and-forget: decode an image URL's natural dimensions and patch the
 * map's width/height. Silent on failure (CORS, 404, etc.) — pins keep
 * working with stale dims; user can manually edit width/height fields
 * if the auto-detect can't reach the image.
 *
 * `sketchFrom` set = this attach came from a BLANK canvas (§4.2): after the
 * dims persist, every pin/zone point scales proportionally from the old
 * square into the image space, then one refresh carries both.
 */
async function autoUpdateMapDims(
  mapId: string,
  url: string,
  sketchFrom: { w: number; h: number } | null = null,
): Promise<void> {
  const dims = await readImageDimsFromUrl(url);
  if (!dims) return;
  const store = getActiveStore();
  if (!store) return;
  try {
    await store.updateMap(mapId, { width: dims.w, height: dims.h });
    if (sketchFrom) {
      const counts = await countSpatialOnMap(store, mapId);
      const scaled = await rescaleSketchOntoImage(store, mapId, sketchFrom, dims);
      if (scaled > 0) toastManager.info(`${spatialPhrase(counts)} scaled onto the image`);
    }
    const elements = await refreshElementsAfterWrite(store);
    toastManager.info(`Map dimensions updated to ${dims.w}×${dims.h}`);
    const hint = smallMapImageHint(dims);
    if (hint) toastManager.info(hint);
  } catch (err) {
    console.error('[element-detail] map dim auto-update failed:', err);
  }
}

// ====== Pure helpers (exported for unit testing) ======

/**
 * The schema's date fields: integer fields named `date` or `*_date`
 * (birth_date, founding_date, start_date, grant_date...). Custom fields are
 * not schema dates, whatever their name.
 */
export function isSchemaDateField(meta: Pick<FieldMeta, 'name' | 'widget'>): boolean {
  if (meta.widget !== 'number' || isExtensionField(meta.name)) return false;
  return meta.name === 'date' || /^[a-z]+(?:_[a-z]+)*_date$/.test(meta.name);
}

/**
 * A stored date as the world's calendar says it, shown beside the
 * number, read-only: the stored integer never changes. Null when there is no
 * calendar, the field is not a date, or the value is not a whole number.
 */
export function calendarDateText(
  meta: Pick<FieldMeta, 'name' | 'widget'>,
  raw: unknown,
  lens: WorldCalendar | null,
): string | null {
  if (!lens || !isSchemaDateField(meta)) return null;
  const n = parseTemporalValue(raw);
  if (n === null || !Number.isInteger(n)) return null;
  return formatStep(lens.config, n);
}

/** The calendar the element page speaks: the world's active one, as the charts room and home resolve it. */
function activeCalendarLens(): WorldCalendar | null {
  const s = getState();
  const worldId = s.active?.worldId;
  const entry = worldId ? s.registry.worlds.find(w => w.id === worldId) : undefined;
  return resolveCalendarLens(s.data.elements, entry?.active_calendar_id, { fallbackToOnly: true, world: s.active?.meta });
}

/**
 * A field's remove, one wording for every kind of field (a plain field's ×
 * and a structured one's): "Remove the field Mood", "Remove the unnamed field".
 */
export function removeFieldName(fieldName: string): string {
  const label = humanizeFieldName(fieldName).trim();
  return label ? `Remove the field ${label}` : 'Remove the unnamed field';
}

/** "image_url" → "Image URL": one copy, in core, for the editor and the sync words. */
export { humanizeFieldName };

/** Stringify a field value for display; null/undefined/'' become empty string. */
export function formatValue(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  return String(raw);
}

/** Icon to render on a link picker button for the given target element type. */
function pickIconFor(target: ElementType | undefined): string {
  if (target && ELEMENT_ICONS[target]) return ELEMENT_ICONS[target];
  return 'add_link';
}

// D9b taxonomy helpers moved to core/taxonomy.ts (the sidebar consumes them
// too — a UI-domain-neutral home). Re-exported so tests + callers keep working.
export { suggestionsForField, reservedValueHint } from '../core/taxonomy';

// The tolerant link reader moved to core/link-ids.ts (#281: the date
// continuity check reads links too). Re-exported so callers keep working.
import { linkIdsOf } from '../core/link-ids';
export { linkIdsOf };
