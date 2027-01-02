/**
 * ElementPickerModal — pick an existing element from the active world.
 *
 * Reusable across single-link fields, multi-link chip editors, and pin placement.
 *
 *   await pickElement({ restrictToType?, excludeIds?, title? })
 *     → Promise<Element | null>
 *
 * Reads from `state.data.elements` (already cached for the active world). The
 * list is capped at 200 rows to keep the DOM cheap; virtualization can come
 * later if real worlds hit the cap.
 */

import { inText } from '../core/bidi';
import { BaseModal } from './modal-base';
import { getState } from '../core/state';
import type { Element, ElementType } from '../core/types';
import { ALL_ELEMENT_TYPES } from '../core/types';
import { ELEMENT_ICONS } from '../core/constants';
import { nameOrUnnamed, typeName, aTypeName } from '../core/type-words';
import { escapeText } from '../core/dom-utils';
import { loreFor } from '../core/parlor-room';

export interface PickElementOptions {
  restrictToType?: ElementType;
  excludeIds?: string[];
  title?: string;
  /**
   * Hard-restrict the candidate pool to these element ids. Useful for the
   * "pinned on this map" overflow picker (Map detail middle pane) — pass the
   * ids of pinned elements and the picker becomes a navigable search over
   * just those, not the whole world.
   */
  restrictToIds?: string[];
  /**
   * The element whose field opened the picker: on a room element's or a
   * reading aid's page it offers the whole world (a Guide picks its Domains),
   * elsewhere the lore (core/parlor-room.ts `loreFor`).
   */
  source?: Element;
  /** A press under the list that makes a new one instead: the picker closes with no pick, then `run` gets what was typed. */
  create?: { label: string; run: (typed: string) => void };
  /** Said of somebody left out whose whole name is typed: `"Skerrow" ${already}`; a function says it of that one. */
  already?: string | ((out: Element) => string);
  /** Said of an empty list before anything is typed. */
  none?: string;
}

const ROW_CAP = 200;

/**
 * Map artifacts are never offered by the GENERIC picker — they're created by
 * drawing/placement, not picked (the type strip already skipped them; the
 * unfiltered "All" list now applies the same rule, so stray pins/markers
 * can't leak into e.g. an element-card or knowledge-subject pick). An
 * explicit `restrictToType: 'zone' | 'pin' | 'marker'` still works — schema
 * fields that target those types keep their pickers.
 */
const GENERIC_PICK_EXCLUDED = new Set<ElementType>(['pin', 'marker', 'zone']);

export function pickElement(opts: PickElementOptions = {}): Promise<Element | null> {
  return new Promise((resolve) => {
    const modal = new ElementPickerModal(opts, (el) => resolve(el));
    modal.open();
  });
}

class ElementPickerModal extends BaseModal {
  private onPick: (el: Element | null) => void;
  private opts: PickElementOptions;
  private resolved = false;

  private search = '';
  /** What the search holds, the rows past the cap too. */
  private items: Element[] = [];
  private typeFilter: ElementType | null = null;

  private listEl!: HTMLElement;
  private countEl!: HTMLElement;
  private stripEl: HTMLElement | null = null;

  constructor(opts: PickElementOptions, onPick: (el: Element | null) => void) {
    super();
    this.opts = opts;
    this.onPick = onPick;
    this.typeFilter = opts.restrictToType ?? null;
  }

  open(): void {
    this.modal = this.buildModal();
    this.show();
    queueMicrotask(() => {
      const search = this.modal?.querySelector<HTMLInputElement>('input[data-role="picker-search"]');
      search?.focus();
    });
    // Escape and the full outside click are BaseModal's (topmost-only;
    // press-and-release); `hide` below settles the promise however the
    // modal closed.
  }

  private cancel(): void {
    this.hide();
  }

  /**
   * Every close path settles the promise. The picker used to
   * run its own Escape listener AFTER BaseModal's: the base hid the picker
   * first, the picker's `isTopmost()` check then failed, and `pickElement()`
   * never resolved. Its own overlay `click` had the same hole behind the
   * base's pointerup close. Resolving here is the pin-prompt idiom.
   */
  protected override hide(): void {
    super.hide();
    if (!this.resolved) {
      this.resolved = true;
      this.onPick(null);
    }
  }

  private buildModal(): HTMLElement {
    // Picker provides its own title row (title + count badge), so skip the
    // base shell's title slot.
    const { overlay, body } = this.buildModalShell({
      panelClass: 'atlas-picker-panel',
      dataModal: 'pick-element',
    });

    const titleText = this.opts.title
      ?? (this.opts.restrictToType
        ? `Pick ${aTypeName(this.opts.restrictToType)}`
        : 'Pick an element');

    body.innerHTML = `
      <div class="atlas-picker-title-row">
        <div class="atlas-modal-title">${escapeText(titleText)}</div>
        <div class="atlas-picker-count" data-role="count">0 elements</div>
      </div>
      <input type="text" class="atlas-input atlas-picker-search" data-role="picker-search" data-let-go placeholder="Search by name…" autocomplete="off" />
      <div class="atlas-picker-strip" data-role="type-strip"></div>
      <div class="atlas-picker-list" data-role="picker-list"></div>
    `;

    this.countEl = body.querySelector<HTMLElement>('[data-role="count"]')!;
    this.listEl = body.querySelector<HTMLElement>('[data-role="picker-list"]')!;
    this.stripEl = body.querySelector<HTMLElement>('[data-role="type-strip"]')!;

    const search = body.querySelector<HTMLInputElement>('[data-role="picker-search"]')!;
    search.addEventListener('input', () => {
      this.search = search.value.trim().toLowerCase();
      this.refreshList();
    });

    // Enter takes the one meant by its whole name; with nobody of that name in the world, it makes the one typed.
    search.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; // 229: the Enter that ends a word being composed
      if (!this.search) return;
      const meant = this.items.filter(this.named);
      if (meant.length === 1) { e.preventDefault(); this.take(meant[0]); }
      // One of that name who is left out here is no reason to make a second.
      else if (this.items.length === 0 && !this.leftOut()) { e.preventDefault(); body.querySelector<HTMLElement>('[data-action="picker-create"]')?.click(); }
      else this.sayWhatEnterNeeds();
    });

    // Type strip — hidden if restrictToType is set.
    if (!this.opts.restrictToType) {
      this.renderTypeStrip();
    } else {
      this.stripEl.remove();
      this.stripEl = null;
    }

    const row = document.createElement('div');
    row.className = 'atlas-picker-create';
    this.listEl.after(row);
    const create = this.opts.create;
    if (create) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'atlas-btn-ghost';
      b.setAttribute('data-action', 'picker-create');
      b.textContent = create.label;
      b.addEventListener('click', () => {
        const typed = search.value.trim();
        this.hide();
        create.run(typed);
      });
      row.appendChild(b);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'atlas-btn-ghost atlas-picker-cancel';
    cancel.setAttribute('data-action', 'picker-cancel');
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => this.cancel());
    row.appendChild(cancel);

    this.refreshList();

    return overlay;
  }

  private renderTypeStrip(): void {
    if (!this.stripEl) return;
    this.stripEl.innerHTML = '';
    this.stripEl.appendChild(this.typeChip('All', null, null));
    ALL_ELEMENT_TYPES.forEach(t => {
      // Map artifacts aren't normally picked — same rule as the list filter.
      if (GENERIC_PICK_EXCLUDED.has(t)) return;
      this.stripEl!.appendChild(this.typeChip(typeName(t), ELEMENT_ICONS[t], t));
    });
  }

  private typeChip(label: string, icon: string | null, type: ElementType | null): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'atlas-picker-chip' + (this.typeFilter === type ? ' is-active' : '');
    if (icon) {
      const ic = document.createElement('span');
      ic.className = 'material-symbols-outlined';
      ic.textContent = icon;
      btn.appendChild(ic);
    }
    const lab = document.createElement('span');
    lab.textContent = label;
    btn.appendChild(lab);
    btn.addEventListener('click', () => {
      this.typeFilter = type;
      this.renderTypeStrip();
      this.refreshList();
    });
    return btn;
  }

  private refreshList(): void {
    // A link offers the lore (conv. 161); a picker given its ids picks from those, room or not.
    const all = this.opts.restrictToIds ? getState().data.elements : loreFor(this.opts.source);
    const exclude = new Set(this.opts.excludeIds ?? []);
    const restrict = this.opts.restrictToIds ? new Set(this.opts.restrictToIds) : null;

    const items = all.filter(el => {
      if (exclude.has(el.id)) return false;
      if (restrict && !restrict.has(el.id)) return false;
      // Generic picks never surface map artifacts — explicit restrictToType
      // is the only door to them (mirrors the type strip).
      if (!this.opts.restrictToType && GENERIC_PICK_EXCLUDED.has(el.type)) return false;
      if (this.typeFilter && el.type !== this.typeFilter) return false;
      if (this.search && !(el.name ?? '').toLowerCase().includes(this.search)) return false;
      return true;
    }).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));

    this.items = items;
    const total = items.length;
    const capped = items.slice(0, ROW_CAP);
    this.countEl.textContent = total > ROW_CAP
      ? `Showing ${ROW_CAP} of ${total}`
      : `${total} ${total === 1 ? 'element' : 'elements'}`;

    this.listEl.innerHTML = '';
    const out = this.leftOut();
    if (capped.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'atlas-picker-empty';
      empty.textContent = out ? this.outWords(out) : this.newName() ?? ((!this.search && this.opts.none) || 'No matching elements');
      this.listEl.appendChild(empty);
      return;
    }
    // Others hold the name typed; the one who is it is left out, and that is said too.
    if (out && !items.some(this.named)) {
      const why = document.createElement('div');
      why.className = 'atlas-picker-empty is-beside';
      why.textContent = this.outWords(out);
      this.listEl.appendChild(why);
    }
    capped.forEach(el => this.listEl.appendChild(this.buildRow(el)));
  }

  private readonly named = (el: Element): boolean => (el.name ?? '').trim().toLowerCase() === this.search;
  /** Somebody of the kind whose whole name is typed, in the world and not in this search. */
  private leftOut(): Element | undefined {
    return this.search && this.typeFilter ? getState().data.elements.find(el => el.type === this.typeFilter && this.named(el)) : undefined;
  }

  /** A name nothing here has, where the search can make one: no mistake, and the press below takes it along. */
  private newName(): string | null {
    const typed = this.modal?.querySelector<HTMLInputElement>('[data-role="picker-search"]')?.value.trim();
    return this.opts.create && typed && this.search ? `“${inText(typed)}” is a new name here. Press ${this.opts.create.label} to use it.` : null;
  }

  private outWords(out: Element): string {
    return `"${nameOrUnnamed(out)}" ${(typeof this.opts.already === 'function' ? this.opts.already(out) : this.opts.already) ?? 'is in this world, but cannot be picked here.'}`;
  }

  /** The name typed is part of others' names, or several bear it: Enter can't choose, and says so. The next letter takes the line away. */
  private sayWhatEnterNeeds(): void {
    if (this.items.length === 0 || this.listEl.querySelector('.is-beside')) return;
    const line = document.createElement('div');
    line.className = 'atlas-picker-empty is-beside';
    line.setAttribute('role', 'status');
    line.textContent = `Press the one you mean${this.opts.create ? `, or ${this.opts.create.label}` : ''}.`;
    this.listEl.prepend(line);
    this.listEl.scrollTop = 0;
  }

  private take(el: Element): void {
    this.resolved = true;
    this.onPick(el);
    this.hide();
  }

  private buildRow(el: Element): HTMLElement {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'atlas-picker-row';
    row.setAttribute('data-element-id', el.id);
    row.innerHTML = `
      <span class="material-symbols-outlined atlas-picker-row-icon">${ELEMENT_ICONS[el.type]}</span>
      <span class="atlas-picker-row-name">${escapeText(nameOrUnnamed(el, { start: true }))}</span>
      <span class="atlas-picker-row-type">${escapeText(typeName(el.type, { supertype: el.supertype }))}</span>
    `;
    row.addEventListener('click', () => this.take(el));
    return row;
  }
}


