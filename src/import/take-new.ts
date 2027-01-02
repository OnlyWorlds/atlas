/**
 * "Take the new one": of what an `add` leaves as yours, what a person ticked is taken instead. Pure.
 *
 * `differsOf` turns what is left into lines a person can judge: both texts, and whether it may be ticked. A
 * line without a `why` may be; one with it stays, for that reason. What is one statement (`togetherOf`: a
 * start and its end, a place on a map) is one line, taken whole or not at all, and from one record. Where
 * the record says only a part of it, the line holds the rest too (`beside`), which stays.
 *
 * `takeInto` is the write's half: the same lines, against the element as it is on disk. A tick is for the
 * text that was seen, so a field that says something else by then stays. The plan holds what was ticked
 * and will be taken (`plan.takes`); the review counts those lines and the applier writes them.
 *
 * `overwriteInto` is the write's half of an overwrite, by the same comparison: what the review read is what was seen.
 */

import type { Element, ElementType, WorldMeta } from '../core/types';
import { isHiddenMark } from '../core/hidden-mark';
import { handsOnAsProposed } from '../core/review-mark';
import { isKnownOf } from '../sync/known-of';
import { isOwnPicture, isPictureAddress } from '../core/own-picture';
import { parseTemporalValue } from '../visualization/timeline/temporal-fields';
import { bothTexts, FOLLOWS, fitsField, holdsText, isEmptyValue, isMark, same, togetherOf, type LeftField } from './add-to';
import type { LeftAsYours, RawRecord } from './types';

/**
 * Why a line may not be ticked: `view` the world is only viewed · `known` the world only knows of the
 * element · `name` · `mark` it says what the element is, or who sees it · `loop` a parent that leads back ·
 * `hidden`, `proposed` the record is marked so and the element is not · `kind` not a value of that field ·
 * `part` what it goes with did not come in · `other` another record of the import speaks here too, and that
 * one counts · `order` beside what stays, the start would come after the end · `editor` yours stands only in the writing room's own copy · `calendar`, `dates` the world's.
 */
export type WhyNot = 'view' | 'known' | 'name' | 'mark' | 'loop' | 'hidden' | 'proposed' | 'kind' | 'part' | 'other' | 'order' | 'editor' | 'calendar' | 'dates';

export interface DifferField { field: string; text: boolean; mine: unknown; theirs: unknown }

/** Of one statement, a field that is not taken with the line. */
export interface BesideField {
  field: string;
  /** What the world holds. */
  mine: unknown;
  /** What it holds once this import's adds are in: another record may fill it. */
  now: unknown;
  /** To be said on the line: mine stays, or another record's comes in. Not said: the record says the same, or there is nothing. */
  shown?: 'stays' | 'comes';
}

/** One line of what differs: a field of an element, or the fields of one statement. */
export interface Differ {
  key: string;
  /** `world`: the world's own block. */
  type: ElementType | 'world';
  id: string;
  name: string;
  fields: DifferField[];
  /** The rest of the statement these fields belong to; empty for a field that stands alone. */
  beside: BesideField[];
  why?: WhyNot;
  /** The record of the import that says it. */
  from: RawRecord;
  /** What is written with it: the fields that only go with one of these, null where the import has none. */
  goesWith: RawRecord;
  /** Another record of the import says something else again. */
  others: boolean;
  ticked: boolean;
  /** Ticked, and it will be taken. A parent that would lead back to the element itself is ticked and not taken. */
  taken: boolean;
}

/** A tick: the record it takes from, and the text of mine it was put beside, the rest of its statement with it. */
export interface Tick { from: RawRecord; mine: unknown[] }
/** By the key of the line. */
export type Ticks = ReadonlyMap<string, Tick>;

export const tickFor = (d: Differ): Tick => ({ from: d.from, mine: mineOf(d) });
const mineOf = (d: Differ): unknown[] => [...d.fields, ...d.beside].map(f => f.mine);

/** What was ticked for one element. */
export interface Take { type: ElementType | 'world'; id: string; name: string; sets: Differ[] }

/** A record of the import that leaves something of a held element as it is. */
export interface LeavingRecord {
  raw: RawRecord;
  id: string;
  /** In disk shape, links resolved. */
  theirs: RawRecord;
  left: readonly LeftField[];
  /** Of `left`: the parents that would lead back to the element itself. */
  loops: readonly LeftField[];
  lost: readonly string[];
  mark?: 'hidden' | 'proposed';
}

/** The first field of the statements that run from one day to another. */
const SPANS = new Set(['start_date', 'grant_date']);

const alike = (a: unknown, b: unknown): boolean => (isEmptyValue(a) ? isEmptyValue(b) : !isEmptyValue(b) && same(a, b));

/**
 * The lines behind `left`, in its order. `heldOf`: the element as the world holds it; `grownOf`: the same
 * with what this import fills in.
 */
export function differsOf(
  left: readonly LeftAsYours[], records: readonly LeavingRecord[],
  heldOf: (id: string) => Element, grownOf: (id: string) => Element, viewOnly: boolean,
): Differ[] {
  const byId = new Map<string, LeavingRecord[]>();
  for (const r of records) { const had = byId.get(r.id); if (had) had.push(r); else byId.set(r.id, [r]); }

  const whyNot = (type: ElementType, r: LeavingRecord, field: string): WhyNot | undefined => {
    const held = heldOf(r.id);
    if (viewOnly) return 'view';
    if (isKnownOf(held)) return 'known';
    if (field === 'name') return 'name';
    if (isMark(field)) return 'mark';
    if (r.loops.some(l => l.field === field)) return 'loop';
    if (r.mark) return r.mark;
    if (!fitsField(type, field, r.theirs[field])) return 'kind';
    if (!isEmptyValue(held[field])) return undefined;
    if (!isEmptyValue(grownOf(r.id)[field])) return 'other';
    return field === 'story' && holdsText(held.atlas_richtext_json) ? 'editor' : undefined;
  };

  /** The rest of the statement, beside what this record says otherwise. */
  const besideOf = (r: LeavingRecord, group: readonly string[] | undefined, parts: readonly LeftField[]): BesideField[] =>
    (group ?? []).filter(g => !parts.some(f => f.field === g)).map(field => {
      const [mine, now] = [heldOf(r.id)[field], grownOf(r.id)[field]];
      const shown = isEmptyValue(now) || (!isEmptyValue(r.theirs[field]) && same(now, r.theirs[field])) ? undefined : isEmptyValue(mine) ? 'comes' as const : 'stays' as const;
      return { field, mine, now, ...(shown ? { shown } : {}) };
    });
  /** What is taken and what stays beside it would begin after its end. */
  const endsFirst = (r: LeavingRecord, group: readonly string[], parts: readonly LeftField[]): boolean => {
    const beside = besideOf(r, group, parts);
    if (!SPANS.has(group[0]) || !beside.some(b => b.shown)) return false;
    const [start, end] = group.map(g => { const b = beside.find(x => x.field === g); return parseTemporalValue(b ? b.now : r.theirs[g]); });
    return start !== null && end !== null && start > end;
  };

  const out: Differ[] = [];
  const said = new Set<string>();
  const statements = new Set<string>();
  for (const l of left) {
    if (l.type === 'world' || said.has(`${l.id}|${l.field}`)) continue;
    const type = l.type;
    const group = togetherOf(type, l.field);
    const statement = `${l.id}|${group?.[0]}`;
    const speaking = byId.get(l.id)!.filter(r => r.left.some(f => f.field === l.field));
    const partsOf = (r: LeavingRecord): LeftField[] => r.left.filter(f => (group ? group.includes(f.field) : f.field === l.field));
    /** The whole of what the record says here may be taken, or why not. */
    const refusal = (r: LeavingRecord): WhyNot | undefined => {
      const own = whyNot(type, r, l.field);
      if (own || !group) return own;
      const parts = partsOf(r);
      if (r.lost.some(f => group.includes(f)) || parts.some(f => whyNot(type, r, f.field))) return 'part';
      if (statements.has(statement) || parts.some(f => said.has(`${l.id}|${f.field}`))) return 'other';
      return endsFirst(r, group, parts) ? 'order' : undefined;
    };
    const why = refusal(speaking[0]);
    const owner = why === undefined ? speaking[0] : speaking.find(r => refusal(r) === undefined);
    const r = owner ?? speaking[0];
    const fields = (owner ? partsOf(r) : r.left.filter(f => f.field === l.field))
      .map(f => ({ field: f.field, text: f.text, mine: heldOf(l.id)[f.field], theirs: r.theirs[f.field] }));
    for (const f of fields) said.add(`${l.id}|${f.field}`);
    if (owner && group) statements.add(statement);
    const goesWith: RawRecord = {};
    for (const [field, leader] of Object.entries(FOLLOWS)) if (fields.some(f => f.field === leader)) goesWith[field] = r.theirs[field] ?? null;
    out.push({
      key: `${type}|${l.id}|${fields[0].field}`, type, id: l.id, name: l.name, fields, beside: owner ? besideOf(r, group, fields) : [], from: r.raw, goesWith,
      ...(owner ? {} : { why }),
      others: !!owner && speaking.some(o => o !== r && fields.some(f => o.left.some(x => x.field === f.field) && whyNot(type, o, f.field) === undefined && !same(o.theirs[f.field], f.theirs))),
      ticked: false, taken: false,
    });
  }
  return out;
}

/** The world's own lines: its texts and its units may be ticked, a calendar that is here never. */
export function worldDiffers(left: readonly LeftField[], mine: Partial<WorldMeta>, theirs: Partial<WorldMeta>, from: RawRecord, viewOnly: boolean): Differ[] {
  return left.map(l => {
    const why: WhyNot | undefined = viewOnly ? 'view' : l.why ?? (l.field === 'calendar' ? 'calendar' : undefined);
    return {
      key: `world||${l.field}`, type: 'world' as const, id: '', name: mine.name ?? '',
      fields: [{ field: l.field, text: l.text, mine: (mine as RawRecord)[l.field], theirs: (theirs as RawRecord)[l.field] }],
      beside: [], ...(why ? { why } : {}), from, goesWith: {}, others: false, ticked: false, taken: false,
    };
  });
}

/** The tick stands on this line: put there beside this very text of mine. */
export function isTicked(d: Differ, ticks: Ticks | undefined): boolean {
  const t = ticks?.get(d.key);
  if (!t || d.why || t.from !== d.from) return false;
  const mine = mineOf(d);
  return t.mine.length === mine.length && mine.every((v, i) => alike(v, t.mine[i]));
}

/** What will be taken, one entry per element. */
export function takesOf(differs: readonly Differ[]): Take[] {
  const byId = new Map<string, Take>();
  for (const d of differs) {
    if (!d.taken) continue;
    const at = `${d.type}|${d.id}`;
    const had = byId.get(at);
    if (had) had.sets.push(d); else byId.set(at, { type: d.type, id: d.id, name: d.name, sets: [d] });
  }
  return [...byId.values()];
}

export interface Taken {
  /** What to write; empty when nothing is taken. */
  patch: RawRecord;
  taken: DifferField[];
  /** Ticked, and left all the same. */
  stayed: DifferField[];
  /** Of `stayed`: how many because mine says something else than when it was ticked. */
  changed: number;
}

/** What of a take goes into the element (or the world's block) as it is now. */
export function takeInto(now: RawRecord, sets: readonly Differ[]): Taken {
  const out: Taken = { patch: {}, taken: [], stayed: [], changed: 0 };
  for (const s of sets) {
    const open = s.type !== 'world' && ((isHiddenMark(s.from) && !isHiddenMark(now)) || (handsOnAsProposed(s.from) && !handsOnAsProposed(now)));
    const news = s.fields.filter(f => !same(now[f.field], f.theirs));
    // A statement is looked at whole: any part of it that is another one now keeps all of it.
    const another = s.fields.length + s.beside.length > 1
      ? s.fields.some(f => !alike(now[f.field], f.mine)) || s.beside.some(b => !alike(now[b.field], b.now) && !alike(now[b.field], b.mine))
      : news.some(f => !isEmptyValue(now[f.field]) && !alike(now[f.field], f.mine));
    if (open || another) {
      out.stayed.push(...news);
      if (another) out.changed += news.length;
      continue;
    }
    if (news.length === 0) continue;
    for (const f of news) out.patch[f.field] = f.theirs;
    for (const [field, value] of Object.entries(s.goesWith)) if (!isEmptyValue(value) || !isEmptyValue(now[field])) out.patch[field] = value;
    out.taken.push(...news);
  }
  return out;
}

/** A story and the editor's own copy of it; a page's blocks, the ids in them and the text made from them. */
const STORY = ['story', 'atlas_richtext_json'] as const;
const PAGE = ['atlas_page_blocks', 'atlas_page_refs', ...STORY] as const;

/**
 * What of an overwrite goes into the element as it is now: a field that still says what the review read (`read`), or
 * what the import says, or what this import wrote there before (`wrote`). One that came since stays, a list of links
 * whole; one statement stays or goes as one (`togetherOf`, a story with its formatting, a page with its text, a field
 * with the one it only goes with), and what is named is the part that changed. An element no review read takes what is
 * empty in it. A picture of the folder never takes the place of an address (`core/own-picture.ts`), nor what goes with it.
 */
export function overwriteInto(now: Element, patch: RawRecord, read?: RawRecord, wrote: RawRecord = {}): { patch: RawRecord; stayed: LeftField[] } {
  const held = now as unknown as RawRecord;
  const cameSince = (field: string): boolean => {
    if ((field in patch && alike(held[field], patch[field])) || (field in wrote && alike(held[field], wrote[field]))) return false;
    if (read) return !alike(held[field], read[field]);
    return field === 'atlas_richtext_json' ? holdsText(held[field]) : !isEmptyValue(held[field]);
  };
  const isPage = 'atlas_page_blocks' in patch || !isEmptyValue(held.atlas_page_blocks);
  const statementOf = (field: string): readonly string[] => {
    const all: readonly string[] | undefined = [...(isPage ? PAGE : []), ...STORY].includes(field as never) ? (isPage ? PAGE : STORY) : undefined;
    if (all) return all;
    const leader = FOLLOWS[field] ?? field;
    const group = togetherOf(now.type, leader)?.filter(f => read || f in patch) ?? [leader];
    return [...group, ...Object.keys(FOLLOWS).filter(f => group.includes(FOLLOWS[f]))];
  };
  const out: { patch: RawRecord; stayed: LeftField[] } = { patch: {}, stayed: [] };
  const named = new Set<string>();
  const keepsAddress = isOwnPicture(patch.image_url) && isPictureAddress(held.image_url);
  for (const [field, value] of Object.entries(patch)) {
    const statement = statementOf(field);
    if (keepsAddress && statement.includes('image_url')) continue;
    const changed = statement.filter(cameSince);
    if (changed.length === 0) { out.patch[field] = value; continue; }
    if (alike(held[field], value)) continue;
    for (const f of changed) {
      // A follower is said by its leader.
      const said = FOLLOWS[f] ?? f;
      if (named.has(said)) continue;
      named.add(said);
      out.stayed.push({ field: said, text: said === 'story' || bothTexts(now, said, said in patch ? patch[said] : held[said]) });
    }
  }
  return out;
}
