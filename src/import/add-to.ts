/**
 * "Add to what's there": what an import may bring to an element the world already holds. Pure.
 *
 *   - a field that is empty in mine and filled in theirs is filled (empty: absent, null, a text of
 *     only spaces, a list with nothing in it; 0 and false are values);
 *   - a list of links is joined: mine first, in my order, then theirs that are not there yet;
 *   - anything else filled in both that differs stays mine, and is named (`left`), so the review can
 *     say it. The same text apart from spaces at its ends is no difference;
 *   - a text field takes a text, a number field a number, a list a list: anything else stays out and is
 *     named, since an empty field of mine is better than one no editor can show.
 *
 * Never changed: the name, the id, the type, `hidden`, and every published profile's key (`isMark`): a
 * proposed mark or a room's mark on somebody's own element would take it out of their world's lists,
 * `hidden` would hide it online, and an identity key would make two beings one. A difference in one is
 * named like any other.
 *
 * A field of Atlas's or another tool's (`atlas_`, `x_`, `shadow_`) is filled whole or left whole: some
 * are lists whose places mean something. Three fields only say something about another one, so they come
 * with it or not at all (`FOLLOWS`). Fields that are one statement together (a start and its end, a
 * place on a map) are filled only when none of them differs (`TOGETHER`): half of theirs beside half of
 * mine is a sentence nobody wrote. Nor is one of them filled when another was lost on the way here
 * (`lost`): a word where a date belongs, a link that stays out.
 *
 * A picture that is a file of the folder never stands against an address of mine (`core/own-picture.ts`):
 * it is no difference, so nothing offers it.
 *
 * The review counts with this and the applier writes with it, against the element as it is on disk at
 * the write, so an edit made in between stays too. What a person ticks of `left` is taken after it, by a
 * rule of its own (`take-new.ts`); nothing here knows of a tick.
 */

import { isProfileField } from '../core/constants';
import { GREW_FROM } from '../core/grew-from';
import type { Element, ElementType, WorldMeta } from '../core/types';
import { relationFieldsFor, scalarKindsFor } from '../editor/field-schema';
import { isKnownOf } from '../sync/known-of';
import { isOwnPicture, isPictureAddress } from '../core/own-picture';
import { deepEqual } from '../sync/sync-engine';
import { parseTemporalValue, TEMPORAL_TYPE_FIELDS } from '../visualization/timeline/temporal-fields';
import { normName } from './normalize';
import type { RawRecord } from './types';

export interface LeftField {
  field: string;
  /** Both sides are text: the review counts "texts" when all are, "values" otherwise. */
  text: boolean;
  /** `dates`: mine is empty, and stays so because dates here were written without one. */
  why?: 'dates';
}

export interface Added {
  /** What to write; empty when nothing comes in, and then nothing is written. */
  patch: RawRecord;
  /** Fields that were empty and are filled. */
  filled: string[];
  /** Lists of links that grow, with the ids that are new in them. */
  joined: Array<{ field: string; ids: string[] }>;
  /** Fields where both say something else: mine stays. */
  left: LeftField[];
}

/** How many new things an `Added` brings: a filled field is one, and so is each new link in a list. */
export function newThings(a: Pick<Added, 'filled' | 'joined'>): number {
  return a.filled.length + a.joined.reduce((n, j) => n + j.ids.length, 0);
}

export function isEmptyValue(v: unknown): boolean {
  return v === undefined || v === null
    || (typeof v === 'string' && v.trim() === '')
    || (Array.isArray(v) && v.length === 0);
}

/** The field that carries the meaning, by the field that only goes with it. */
export const FOLLOWS: Readonly<Record<string, string>> = {
  atlas_richtext_json: 'story',          // the editor's copy of that text
  atlas_page_refs: 'atlas_page_blocks',  // the ids inside those blocks
  element_type: 'element_id',            // the type of the element a pin names
};

/** Fields that say one thing together, by the names on disk. */
const TOGETHER: ReadonlyArray<{ type?: ElementType; fields: readonly string[] }> = [
  { fields: ['supertype', 'subtype'] },
  { fields: ['start_date', 'end_date'] },
  { fields: ['grant_date', 'revoke_date'] },
  { type: 'pin', fields: ['map_id', 'x', 'y', 'z'] },
  { type: 'marker', fields: ['zone_id', 'map_id', 'x', 'y', 'z', 'order'] },
  { type: 'map', fields: ['image_url', 'width', 'height'] },
];

/** The fields that say one thing with this one, itself included; undefined for a field that stands alone. */
export function togetherOf(type: ElementType, field: string): readonly string[] | undefined {
  return TOGETHER.find(t => (!t.type || t.type === type) && t.fields.includes(field))?.fields;
}

/** What an element is, who sees it, or what another tool holds it to be: never put on an element of mine. What it grew from is none of these: somebody's word of it, filled in where mine has none. */
export function isMark(field: string): boolean {
  return field === 'hidden' || (isProfileField(field) && field !== GREW_FROM);
}

/** The two say the same: spaces at a text's ends apart. */
export function same(mine: unknown, theirs: unknown): boolean {
  if (typeof mine === 'object' || typeof theirs === 'object') return deepEqual(mine, theirs);
  const flat = (v: unknown): string => String(v).replace(/\r\n/g, '\n').trim();
  return flat(mine) === flat(theirs);
}

/** Words in the editor's own copy of a story: a text whose plain half another tool dropped is still a text. */
export function holdsText(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return typeof doc === 'string' && doc.trim() !== '';
  const node = doc as { type?: unknown; text?: unknown; content?: unknown };
  if (typeof node.text === 'string' && node.text.trim() !== '') return true;
  return Array.isArray(node.content) && node.content.some(holdsText);
}

/** Of the kind the field takes; a field the standard does not type takes any. */
export function fitsField(type: ElementType, field: string, value: unknown): boolean {
  return fits(relationFieldsFor(type).find(r => r.diskField === field), scalarKindsFor(type).get(field), value);
}
function fits(rel: { kind: 'single' | 'multi' } | undefined, kind: 'text' | 'integer' | 'number' | undefined, value: unknown): boolean {
  if (rel) return rel.kind === 'multi' ? Array.isArray(value) : typeof value === 'string';
  return kind === undefined || (kind === 'text' ? typeof value === 'string' : typeof value === 'number' && Number.isFinite(value));
}

/** The field is a text in both: what stays is counted as one, a value otherwise. */
export function bothTexts(mine: Element, field: string, theirs: unknown): boolean {
  const kinds = scalarKindsFor(mine.type);
  return typeof theirs === 'string' && !relationFieldsFor(mine.type).some(r => r.diskField === field)
    && (kinds.has(field) ? kinds.get(field) === 'text' : typeof mine[field] === 'string' || isEmptyValue(mine[field]));
}

/** `theirs` is in disk shape with its links resolved to ids (reconcile's pass 2); `lost` by the names on disk. */
export function addTo(mine: Element, theirs: RawRecord, lost: readonly string[] = []): Added {
  const out: Added = { patch: {}, filled: [], joined: [], left: [] };
  const held = mine as unknown as RawRecord;
  const type: ElementType = mine.type;
  const rels = new Map(relationFieldsFor(type).map(r => [r.diskField, r]));
  const texts = scalarKindsFor(type);
  // A body the world only knows of is never written: whatever comes in for it stays out, and is named.
  const closed = isKnownOf(mine);
  const leave = (field: string, value: unknown): void => { out.left.push({ field, text: bothTexts(mine, field, value) }); };

  /** What keeps the statement it belongs to as mine, and is not named for it. */
  const stays = [...lost];
  for (const [field, value] of Object.entries(theirs)) {
    if (field === 'id' || field === 'type' || field === 'x_served_trimmed' || field in FOLLOWS) continue;
    if (isEmptyValue(value)) continue;
    const own = held[field];

    if (field === 'name') {
      if (normName(String(own ?? '')) !== normName(String(value))) leave(field, value);
      continue;
    }
    if (closed || isMark(field)) {
      if (value !== false && !same(own, value)) leave(field, value);
      continue;
    }
    if (rels.get(field)?.kind === 'multi' && Array.isArray(value) && (isEmptyValue(own) || Array.isArray(own))) {
      const list: unknown[] = Array.isArray(own) ? own : [];
      const there = new Set(list.map(id => String(id).toLowerCase()));
      const ids: string[] = [];
      for (const id of value as string[]) {
        if (there.has(id.toLowerCase())) continue;
        there.add(id.toLowerCase());
        ids.push(id);
      }
      if (ids.length === 0) continue;
      out.patch[field] = [...list, ...ids];
      out.joined.push({ field, ids });
      continue;
    }
    if (field === 'image_url' && isOwnPicture(value) && isPictureAddress(own)) { stays.push(field); continue; }
    const empty = isEmptyValue(own) && !(field === 'story' && holdsText(held.atlas_richtext_json));
    if (!empty) {
      if (!same(own, value)) leave(field, value);
      continue;
    }
    if (!fits(rels.get(field), texts.get(field), value)) { leave(field, value); continue; }
    out.patch[field] = value;
    out.filled.push(field);
  }

  for (const { type: only, fields } of TOGETHER) {
    if ((only && only !== type) || !fields.some(f => stays.includes(f) || out.left.some(l => l.field === f))) continue;
    for (const f of fields) {
      if (!(f in out.patch)) continue;
      delete out.patch[f];
      out.filled.splice(out.filled.indexOf(f), 1);
      leave(f, theirs[f]);
    }
  }
  for (const [field, leader] of Object.entries(FOLLOWS)) {
    if (leader in out.patch && !isEmptyValue(theirs[field])) out.patch[field] = theirs[field];
  }
  return out;
}

/** The world's clock and calendar name one another's steps, so they come in together or not at all. */
const CALENDAR_FIELDS = ['time_format_names', 'time_format_equivalents', 'time_basic_unit', 'time_current', 'time_range_min', 'time_range_max'] as const;
const WORLD_FIELDS = ['description', 'image_url', 'length_unit', 'mass_unit', 'distance_unit'] as const;

export interface WorldAdded {
  patch: Partial<WorldMeta>;
  /** `calendar` stands for the clock and the calendar together. */
  filled: string[];
  left: LeftField[];
}

/** A date stands somewhere in these elements: a clock or a calendar brought in now would give it another meaning. */
export function holdsDates(elements: readonly Element[]): boolean {
  return elements.some(e => {
    const at = TEMPORAL_TYPE_FIELDS[e.type];
    const body = e as unknown as RawRecord;
    return !!at && (parseTemporalValue(body[at.start]) !== null || (!!at.end && parseTemporalValue(body[at.end]) !== null));
  });
}

/** What a date is counted in. */
const COUNTED_IN = ['time_format_names', 'time_format_equivalents', 'time_basic_unit'] as const;

/** Theirs counts its dates in something else than this world does; a world with neither calendar nor dates has no count yet. */
export function countsOtherwise(mine: Partial<WorldMeta>, theirs: Partial<WorldMeta>, dated: boolean): boolean {
  const own = mine as RawRecord;
  const inc = theirs as RawRecord;
  if (!dated && CALENDAR_FIELDS.every(f => isEmptyValue(own[f]))) return false;
  return COUNTED_IN.some(f => !isEmptyValue(inc[f]) && !same(own[f] ?? '', inc[f]));
}

/**
 * The same rule for the world's own block. Its name is never touched, and never counted: the merge names
 * its world. `dated`: the world's elements hold a date (`holdsDates`), so an empty calendar stays empty.
 */
export function addToWorld(mine: Partial<WorldMeta>, theirs: Partial<WorldMeta>, dated = false): WorldAdded {
  const own = mine as RawRecord;
  const inc = theirs as RawRecord;
  const patch: RawRecord = {};
  const out: WorldAdded = { patch: patch as Partial<WorldMeta>, filled: [], left: [] };
  for (const f of WORLD_FIELDS) {
    if (isEmptyValue(inc[f])) continue;
    if (f === 'image_url' && isOwnPicture(inc[f]) && isPictureAddress(own[f])) continue;
    if (isEmptyValue(own[f])) { patch[f] = inc[f]; out.filled.push(f); }
    else if (!same(own[f], inc[f])) out.left.push({ field: f, text: true });
  }
  const brought = CALENDAR_FIELDS.filter(f => !isEmptyValue(inc[f]));
  if (brought.length > 0) {
    if (CALENDAR_FIELDS.every(f => isEmptyValue(own[f]))) {
      if (dated) out.left.push({ field: 'calendar', text: false, why: 'dates' });
      else {
        for (const f of brought) patch[f] = inc[f];
        out.filled.push('calendar');
      }
    } else if (brought.some(f => !same(own[f] ?? '', inc[f]))) out.left.push({ field: 'calendar', text: false });
  }
  return out;
}
