/**
 * The review's count of each type, opened into its names, and a name into what the import says of it:
 * its fields, and what else in the import links to it or speaks of it. In a merge it says beside each
 * field what will be added and what stays as it is, so a person checks one place before the press.
 *
 * Nothing is written by opening. One type is open at a time, so its names stand right under the counts.
 * A type draws its first names and a press draws the rest; a name's inside is made when it opens.
 */
import { ELEMENT_ICONS } from '../core/constants';
import { escapeText } from '../core/dom-utils';
import { humanizeFieldName } from '../core/field-name';
import { capitalise, nameOrUnnamed, missingLabel, theUnnamed, typeName, typeNameStart } from '../core/type-words';
import type { Element, ElementType } from '../core/types';
import { relationFieldsFor } from '../editor/field-schema';
import { isEmptyValue, newThings } from '../import/add-to';
import type { FieldSaid, ImportEntry, LinkSaid, NamesIndex } from '../import/names-index';
import type { ImportPlan, RawRecord, RecordOutcome } from '../import/types';
import type { NearNames } from '../import/near-names';
import { aType, countWord, FIRST_NAMES, haveHtml } from './import-review';

/** What is open, kept by the room, so a review drawn anew stands as it stood. */
export interface NamesOpen { type: ElementType | null; names: Set<RawRecord>; all: Set<ElementType> }
export const nothingOpen = (): NamesOpen => ({ type: null, names: new Set(), all: new Set() });

/** A long text is shown to here; the import brings it whole. */
const TEXT_SHOWN = 1500;
/** How many whose text speaks of a name are said by name. */
const SPEAKERS = 20;

export interface NamesOpts {
  index: NamesIndex;
  plan: ImportPlan;
  /** Merging into the open world: names say what happens to them there. */
  merging: boolean;
  /** False when the import goes into a world that is not open: what a name finds there cannot be said yet. */
  worldRead: boolean;
  /** The open world's elements, for the names behind its ids. */
  existing: readonly Element[];
  open: NamesOpen;
  /** Whom of its kind the open world holds under a name like a new one; absent where nobody is asked. */
  near?: NearNames | null;
}

const entryName = (e: ImportEntry): string => e.name || capitalise(theUnnamed(e.type, { world: null }));
const bdi = (text: string): string => `<bdi>${escapeText(text)}</bdi>`;

function outcomeWords(o: RecordOutcome | undefined): string {
  if (!o) return '';
  if (o.action === 'insert') return 'new';
  if (o.action === 'update') return 'update';
  if (o.action === 'skip') return 'skip';
  if (o.action === 'unsure') return 'left out';
  if (o.action === 'closed') return 'made by others';
  if (o.action === 'marked') return `${o.mark}, left out`;
  const n = newThings(o.added!);
  const left = o.added!.left.length;
  const bits = [n ? `${n} added` : '', o.taken ? `${o.taken.length} new taken` : '', left ? `${left} left as yours` : ''].filter(Boolean);
  return bits.join(', ') || 'unchanged';
}

/** The name behind an id of the plan: an element of the open world, or one this import makes. Built when first asked. */
export function namesById(index: NamesIndex, plan: ImportPlan, existing: readonly Element[]): (id: string) => string {
  let nameById: Map<string, string> | null = null;
  return id => {
    if (!nameById) {
      nameById = new Map();
      for (const entries of index.byType.values()) for (const e of entries) {
        const o = plan.outcomes.get(e.raw);
        if (o?.action === 'insert') nameById.set(o.id.toLowerCase(), entryName(e));
      }
      for (const e of existing) nameById.set(e.id.toLowerCase(), nameOrUnnamed(e, { start: true }));
    }
    return nameById.get(id.trim().toLowerCase()) ?? missingLabel('element');
  };
}

export function mountImportNames(host: HTMLElement, opts: NamesOpts): void {
  const { index, plan, merging, open } = opts;
  if (open.type && !index.byType.has(open.type)) open.type = null;

  let heldById: Map<string, Element> | null = null;
  const nameOf = namesById(index, plan, opts.existing);
  const heldOf = (id: string): Element | undefined => {
    heldById ??= new Map(opts.existing.map(e => [e.id, e]));
    return heldById.get(id);
  };

  const textHtml = (value: unknown): string => {
    const text = typeof value === 'string' ? value.trim() : typeof value === 'object' ? JSON.stringify(value) : value === true ? 'yes' : value === false ? 'no' : String(value);
    const rest = text.length - TEXT_SHOWN;
    return rest > 0
      ? `${bdi(`${text.slice(0, TEXT_SHOWN)}…`)} <span class="is-dim">(${rest.toLocaleString('en')} more characters come in too)</span>`
      : bdi(text);
  };
  const linkHtml = (l: LinkSaid): string => {
    if (l.found) return l.oneOf ? `${bdi(l.name)} <span class="is-dim">(one of ${countWord(l.oneOf)} here)</span>` : bdi(l.name);
    if (l.dropped === 'type') return `${bdi(l.name)} <span class="is-dim">(${escapeText(aType(l.is!))}, left out)</span>`;
    if (l.dropped === 'twins') return `${bdi(l.name)} <span class="is-dim">(more than one here, left out)</span>`;
    if (l.byId) return `<span class="is-dim">${escapeText(missingLabel('element'))}${l.dropped ? ', left out' : ''}</span>`;
    return `${bdi(l.name)} ${opts.worldRead ? ' <span class="is-dim">(not found, left out)</span>' : ''}`;
  };
  const mineHtml = (held: RawRecord, field: string, isLink: boolean): string => {
    const v = held[field];
    if (v === undefined || v === null || v === '') return '';
    return isLink ? (Array.isArray(v) ? v : [v]).map(id => bdi(nameOf(String(id)))).join(', ') : textHtml(v);
  };

  /** A field's row, with what a merge does to it. */
  const rowHtml = (f: FieldSaid, tag: string): string => `
    <div class="atlas-import-one-row"><dt>${escapeText(humanizeFieldName(f.field))}</dt><dd>${f.links ? f.links.map(linkHtml).join(', ') : textHtml(f.value)}${tag}</dd></div>`;

  function oneHtml(entry: ImportEntry): string {
    const outcome = plan.outcomes.get(entry.raw);
    const added = merging && outcome?.action === 'add' ? outcome.added! : null;
    const rels = relationFieldsFor(entry.type);
    const diskOf = (field: string): string => rels.find(r => r.schemaField === field)?.diskField ?? field;
    const schemaOf = (field: string): string => rels.find(r => r.diskField === field)?.schemaField ?? field;
    const held = added ? heldOf(outcome!.id) as unknown as RawRecord | undefined : undefined;
    const tagOf = (f: FieldSaid): string => {
      if (!added) return '';
      const field = diskOf(f.field);
      if (added.filled.includes(field)) return '<span class="atlas-import-one-tag is-added">Added</span>';
      const joined = added.joined.find(j => j.field === field);
      if (joined) return `<span class="atlas-import-one-tag is-added">Added: ${joined.ids.map(id => bdi(nameOf(id))).join(', ')}</span>`;
      if (outcome!.taken?.includes(field)) {
        const mine = held ? mineHtml(held, field, !!f.links) : '';
        return `<span class="atlas-import-one-tag is-added">${mine ? `Taken instead of yours: ${mine}` : 'Taken'}</span>`;
      }
      if (outcome!.passed?.includes(field)) return '<span class="atlas-import-one-tag">Another record of this import is taken here</span>';
      if (added.left.some(l => l.field === field)) {
        const mine = held ? mineHtml(held, field, !!f.links) : '';
        return `<span class="atlas-import-one-tag is-left">Yours stays${mine ? `: ${mine}` : ' as it is'}</span>`;
      }
      return f.links && !f.links.some(l => l.found) ? '' : '<span class="atlas-import-one-tag">Already there</span>';
    };

    const fields = index.fieldsOf(entry);
    if (added) {
      // The counts cover every field, a tool's own too, so a merge names those that move or stay.
      const shown = new Set(fields.map(f => diskOf(f.field)));
      const others = [...added.filled, ...added.left.map(l => l.field), ...outcome!.taken ?? [], ...outcome!.passed ?? []].filter(f => !shown.has(f));
      for (const field of new Set(others)) fields.push({ field: schemaOf(field), value: entry.raw[schemaOf(field)] });
    }
    const whoHtml = (label: string, who: readonly ImportEntry[], most: number): string =>
      `<b>${label}</b> ${who.slice(0, most).map(e => `${bdi(entryName(e))} (${escapeText(typeNameStart(e.type, { world: null }))})`).join(', ')}${who.length > most ? `<span class="is-dim"> and ${(who.length - most).toLocaleString('en')} more</span>` : ''}`;
    const links = index.linkedFrom(entry);
    const texts = index.spokenOfIn(entry);
    const onlyName = Object.entries(entry.raw).every(([field, value]) => field === 'name' || field === 'id' || field === 'type' || isEmptyValue(value));
    return `
      ${fields.length ? `<dl>${fields.map(f => rowHtml(f, tagOf(f))).join('')}</dl>` : `<p class="is-dim">${onlyName ? 'The import holds only its name.' : 'The import holds its name, and nothing else that shows here.'}</p>`}
      <p class="atlas-import-one-by" data-role="linked-from">${links.length ? whoHtml('Linked from:', links, FIRST_NAMES) : 'Nothing else in this import links to it.'}</p>
      ${texts.length ? `<p class="atlas-import-one-by" data-role="named-in-text">${whoHtml('Named in the text of:', texts, SPEAKERS)}</p>` : ''}`;
  }

  function nameRows(type: ElementType, from: number, to: number): string {
    return index.byType.get(type)!.slice(from, to).map((e, i) => {
      const at = from + i;
      const isOpen = open.names.has(e.raw);
      const outcome = plan.outcomes.get(e.raw);
      const says = merging ? outcomeWords(outcome) : '';
      const have = outcome?.action === 'insert' && opts.near ? haveHtml(opts.near(type, e.name)) : '';
      return `<li><button type="button" class="atlas-import-name-row" data-open-name="${type}:${at}" aria-expanded="${isOpen}" aria-controls="imp-one-${type}-${at}">
        <span class="material-symbols-outlined" aria-hidden="true">chevron_right</span><span class="atlas-import-name-text">${bdi(entryName(e))}</span>${says ? `<span class="atlas-import-name-says">${escapeText(says)}${have}</span>` : ''}
      </button><div class="atlas-import-one" id="imp-one-${type}-${at}" ${isOpen ? '' : 'hidden'}>${isOpen ? oneHtml(e) : ''}</div></li>`;
    }).join('');
  }

  function namesHtml(type: ElementType): string {
    const total = index.byType.get(type)!.length;
    const drawn = open.all.has(type) ? total : Math.min(total, FIRST_NAMES);
    return `<ul class="atlas-import-names-list" aria-label="${escapeText(typeNameStart(type, { many: true, world: null }))}">${nameRows(type, 0, drawn)}</ul>
      ${drawn < total ? `<button type="button" class="atlas-btn-link atlas-import-names-rest" data-names-rest="${type}">Show the other ${(total - drawn).toLocaleString('en')}</button>` : ''}`;
  }

  host.innerHTML = `
    <div class="atlas-import-types-row">
      ${[...index.byType].map(([type, entries]) => `<button type="button" class="atlas-import-type-count-btn" data-open-type="${type}" aria-expanded="${open.type === type}" aria-controls="imp-names">
        <span class="material-symbols-outlined" aria-hidden="true">${escapeText(ELEMENT_ICONS[type] ?? 'category')}</span><span>${entries.length.toLocaleString('en')} ${escapeText(typeName(type, { many: entries.length !== 1, world: null }))}</span></button>`).join('')}
    </div>
    <div class="atlas-import-names" id="imp-names" ${open.type ? '' : 'hidden'}>${open.type ? namesHtml(open.type) : ''}</div>`;
  const panel = host.querySelector<HTMLElement>('.atlas-import-names')!;

  host.addEventListener('click', e => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!btn) return;
    const { openType, openName, namesRest } = btn.dataset;
    if (openType) {
      open.type = open.type === openType ? null : openType as ElementType;
      for (const b of host.querySelectorAll<HTMLElement>('[data-open-type]')) b.setAttribute('aria-expanded', String(b.dataset.openType === open.type));
      panel.hidden = !open.type;
      panel.innerHTML = open.type ? namesHtml(open.type) : '';
    } else if (openName) {
      const [type, at] = openName.split(':');
      const entry = index.byType.get(type as ElementType)![Number(at)];
      const one = btn.nextElementSibling as HTMLElement;
      const now = !open.names.has(entry.raw);
      if (now) open.names.add(entry.raw); else open.names.delete(entry.raw);
      btn.setAttribute('aria-expanded', String(now));
      one.hidden = !now;
      one.innerHTML = now ? oneHtml(entry) : '';
    } else if (namesRest) {
      const type = namesRest as ElementType;
      open.all.add(type);
      const list = panel.querySelector('ul')!;
      const first = list.children.length;
      list.insertAdjacentHTML('beforeend', nameRows(type, first, index.byType.get(type)!.length));
      btn.remove();
      // The press is gone with what it asked for: the keyboard goes on at the first name it brought.
      list.children[first]?.querySelector('button')?.focus();
    }
  });
}
