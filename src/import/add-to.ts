/**
 * "Add to what's there": what an import may bring to an element the world already holds. Pure.
 *
 *   - a field that is empty in mine and filled in theirs is filled (empty: absent, null, a text of
 *     only spaces, a list with nothing in it; 0 and false are values);
 *   - a list of links is joined: mine first, in my order, then theirs that are not there yet;
 *   - anything else filled in both that differs stays mine, and is named (`left`), so the review can
 *     say it. The same text apart from spaces at its ends is no difference.
 *
 * Never changed: the name, the id, the type, and the marks that say what an element is or who sees it
 * (`isMark`): a proposed mark or a room's mark on somebody's own element would take it out of their
 * world's lists, and `hidden` would hide it online. A difference in one is named like any other.
 *
 * A field of Atlas's or another tool's (`atlas_`, `x_`, `shadow_`) is filled whole or left whole: some
 * are lists whose places mean something. Three fields only say something about another one, so they come
 * with it or not at all (`FOLLOWS`).
 *
 * The review counts with this and the applier writes with it, against the element as it is on disk at
 * the write, so an edit made in between stays too.
 */

import { isExtensionField, SERVER_MARK_FIELDS } from '../core/constants';
import type { Element, ElementType, WorldMeta } from '../core/types';
import { relationFieldsFor, scalarKindsFor } from '../editor/field-schema';
import { isKnownOf } from '../sync/known-of';
import { deepEqual } from '../sync/sync-engine';
import { normName } from './normalize';
import type { RawRecord } from './types';

export interface LeftField {
  field: string;
  /** Both sides are text: the review counts "texts" when all are, "values" otherwise. */
  text: boolean;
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
const FOLLOWS: Readonly<Record<string, string>> = {
  atlas_richtext_json: 'story',          // the editor's copy of that text
  atlas_page_refs: 'atlas_page_blocks',  // the ids inside those blocks
  element_type: 'element_id',            // the type of the element a pin names
};

const MARK_PREFIXES = ['x_review_', 'x_room_', 'x_packet_', 'x_charter_'];
/** A mark that says what an element is or who sees it: never put on an element of mine. */
function isMark(field: string): boolean {
  return field === 'hidden' || field === 'x_record' || MARK_PREFIXES.some(p => field.startsWith(p));
}

function same(mine: unknown, theirs: unknown): boolean {
  if (typeof mine === 'object' || typeof theirs === 'object') return deepEqual(mine, theirs);
  const flat = (v: unknown): string => String(v).replace(/\r\n/g, '\n').trim();
  return flat(mine) === flat(theirs);
}

/** Words in the editor's own copy of a story: a text whose plain half another tool dropped is still a text. */
function holdsText(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return typeof doc === 'string' && doc.trim() !== '';
  const node = doc as { type?: unknown; text?: unknown; content?: unknown };
  if (typeof node.text === 'string' && node.text.trim() !== '') return true;
  return Array.isArray(node.content) && node.content.some(holdsText);
}

/** `theirs` is in disk shape with its links resolved to ids (reconcile's pass 2). */
export function addTo(mine: Element, theirs: RawRecord): Added {
  const out: Added = { patch: {}, filled: [], joined: [], left: [] };
  const held = mine as unknown as RawRecord;
  const type: ElementType = mine.type;
  const rels = new Map(relationFieldsFor(type).map(r => [r.diskField, r]));
  const texts = scalarKindsFor(type);
  // A body the world only knows of is never written: whatever comes in for it stays out, and is named.
  const closed = isKnownOf(mine);
  const leave = (field: string, value: unknown): void => {
    const text = !rels.has(field) && typeof value === 'string'
      && (texts.has(field) ? texts.get(field) === 'text' : typeof held[field] === 'string' || isEmptyValue(held[field]));
    out.left.push({ field, text });
  };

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
    const empty = isEmptyValue(own) && !(field === 'story' && holdsText(held.atlas_richtext_json));
    if (!empty) {
      if (!same(own, value)) leave(field, value);
      continue;
    }
    out.patch[field] = value;
    out.filled.push(field);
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

/** The same rule for the world's own block. Its name is never touched, and never counted: the merge names its world. */
export function addToWorld(mine: Partial<WorldMeta>, theirs: Partial<WorldMeta>): WorldAdded {
  const own = mine as RawRecord;
  const inc = theirs as RawRecord;
  const patch: RawRecord = {};
  const out: WorldAdded = { patch: patch as Partial<WorldMeta>, filled: [], left: [] };
  for (const f of WORLD_FIELDS) {
    if (isEmptyValue(inc[f])) continue;
    if (isEmptyValue(own[f])) { patch[f] = inc[f]; out.filled.push(f); }
    else if (!same(own[f], inc[f])) out.left.push({ field: f, text: true });
  }
  const brought = CALENDAR_FIELDS.filter(f => !isEmptyValue(inc[f]));
  if (brought.length > 0) {
    if (CALENDAR_FIELDS.every(f => isEmptyValue(own[f]))) {
      for (const f of brought) patch[f] = inc[f];
      out.filled.push('calendar');
    } else if (brought.some(f => !same(own[f] ?? '', inc[f]))) out.left.push({ field: 'calendar', text: false });
  }
  return out;
}

/** True for a field the review never lists among an import's own: Atlas's, another tool's. */
export function isOthersField(field: string): boolean {
  return isExtensionField(field) || (SERVER_MARK_FIELDS as readonly string[]).includes(field);
}
