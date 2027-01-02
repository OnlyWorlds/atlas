/**
 * What the Data room's review says of a plan: the choices for what the world already holds, the row of
 * counts, and the names behind a count. Strings only; the room mounts them (`import-room.ts`).
 */
import { humanizeFieldName } from '../core/field-name';
import { escapeText } from '../core/dom-utils';
import { inText } from '../core/bidi';
import { nameOrUnnamed, typeNameStart } from '../core/type-words';
import type { Element, ElementType } from '../core/types';
import type { ApplyResult } from '../import/apply-import-plan';
import type { NearNames } from '../import/near-names';
import type { ConflictResolution, DroppedLink, ImportPlan, ImportReport, LeftAsYours } from '../import/types';

export const CONFLICT_CHOICES: ReadonlyArray<{ value: ConflictResolution; label: string; says: string }> = [
  { value: 'add', label: "Add to what's there", says: 'Fills what is empty and joins lists. Where both say something, yours stays, unless you take the new one.' },
  { value: 'skip', label: 'Keep yours', says: 'Leaves them as they are.' },
  { value: 'overwrite', label: 'Overwrite with imported', says: 'Replaces each field the import has, lists of links too. One that changes after this review opens stays.' },
];

export function conflictHtml(r: ImportReport, chosen: ConflictResolution): string {
  const n = r.matched;
  if (n === 0) return '';
  return `
    <div class="atlas-import-conflict" data-role="conflict" role="radiogroup" aria-labelledby="imp-conflict-head">
      <span class="atlas-import-conflict-count" id="imp-conflict-head">${n} already exist${n === 1 ? 's' : ''} in this world</span>
      ${CONFLICT_CHOICES.map(c => `<label class="atlas-import-radio has-sub"><input type="radio" name="imp-conflict" value="${c.value}" ${c.value === chosen ? 'checked' : ''}/> <span>${escapeText(c.label)}<small>${escapeText(c.says)}</small></span></label>`).join('')}
    </div>`;
}

/** A field inside a line: "description", "image URL", "STR". */
export function fieldInLine(field: string): string {
  const label = humanizeFieldName(field);
  return /^[A-Z][A-Z]/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

export const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** "2 texts left as yours": texts when every one is, values otherwise; '' when nothing stays against the import. */
export function leftWords(left: readonly LeftAsYours[]): string {
  if (left.length === 0) return '';
  const word = left.every(l => l.text) ? 'text' : 'value';
  return `${left.length} ${word}${left.length === 1 ? '' : 's'} left as yours`;
}

/** "the world's description and image filled in", or ''. */
export function worldFilledWords(filled: readonly string[]): string {
  if (filled.length === 0) return '';
  return `the world's ${andList(filled.map(f => (f === 'image_url' ? 'image' : fieldInLine(f))))} filled in`;
}

/** "a Location", as the review writes a type beside a name. */
export function aType(type: ElementType): string {
  const word = typeNameStart(type, { world: null });
  return `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;
}

/** One line per link that stays out: whose it is, its field, and what it names or why it does not come in. */
export function droppedLines(dropped: readonly DroppedLink[]): string[] {
  return dropped.map(d => {
    const what = d.why === 'id' ? 'an id that no element here has'
      : d.why === 'type' ? `<bdi>${escapeText(nameOrUnnamed({ type: d.is!, name: d.named }))}</bdi> (${escapeText(aType(d.is!))})`
      : `<bdi>${escapeText(d.value.trim())}</bdi>${d.why === 'twins' ? ' (more than one of this name here)' : ' (not found)'}`;
    return `<bdi>${escapeText(nameOrUnnamed({ type: d.type, name: d.element }, { start: true }))}</bdi>: ${escapeText(fieldInLine(d.field))}, ${what}`;
  });
}

/** Links that stayed out, for the line after the import. */
export function droppedWords(dropped: readonly DroppedLink[]): string {
  const n = dropped.length;
  if (n === 0) return '';
  const s = n === 1 ? '' : 's';
  const why = [
    dropped.some(d => d.why === undefined || d.why === 'id') ? 'are missing' : '',
    dropped.some(d => d.why === 'twins') ? 'share a name' : '',
    dropped.some(d => d.why === 'type') ? 'are of another type' : '',
  ].filter(Boolean);
  if (why.length === 1 && why[0] === 'are missing') return `${n} link${s} to missing elements dropped`;
  return `${n} link${s} left out, to elements that ${why.length < 2 ? why[0] : `${why.slice(0, -1).join(', ')} or ${why[why.length - 1]}`}`;
}

/** So many owners of a picture are named; of a big world's the rest are counted. */
const OWNERS_NAMED = 4;

/** Pictures whose file is not in this world, in one line however many they are; '' for none. `name` draws a name for where the line stands. */
export function picturesOutLine(out: ImportReport['picturesOut'], name: (s: string) => string): string {
  if (out.length === 0) return '';
  const owners = out.map(p => (p.type === 'world' ? 'the world' : name(nameOrUnnamed({ type: p.type, name: p.name }))));
  const shown = owners.length > OWNERS_NAMED ? [...owners.slice(0, OWNERS_NAMED - 1), `${owners.length - OWNERS_NAMED + 1} more`] : owners;
  return out.length === 1
    ? `The picture of ${andList(shown)} is a file that did not come with this import, so it stays out`
    : `The pictures of ${andList(shown)} are files that did not come with this import, so they stay out`;
}

/** What did not come in, for the line after the import. */
export const stayedOutWords = (r: ImportReport): string => [droppedWords(r.droppedLinks), picturesOutLine(r.picturesOut, inText)].filter(Boolean).join('. ');

const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
export const countWord = (n: number): string => NUMBER_WORDS[n] ?? String(n);

/**
 * What a person should know before the press, a line each: a name that several elements of the world
 * answer to, so nothing is written for it; a new name on the id of one that is here; the elements that are not theirs to change; what the import
 * itself marks as hidden or proposed; dates of another calendar; and a name that stands on several
 * records of the import.
 */
export function saidLines(r: ImportReport, choice: ConflictResolution): string[] {
  const nothing = choice === 'overwrite' ? 'nothing is overwritten' : 'nothing is added';
  return [
    ...r.unsure.map(u => `<bdi>${escapeText(u.name.trim())}</bdi>: ${countWord(u.here)} of this name are here, so ${nothing}`),
    ...r.heldIds.map(h => `<bdi>${escapeText(h.name.trim())}</bdi> has the id of your <bdi>${escapeText(h.held.trim())}</bdi>, and comes in as a new element${h.rename ? `. If they are the same, rename <bdi>${escapeText(h.held.trim())}</bdi> to <bdi>${escapeText(h.name.trim())}</bdi> first, then load this again` : ''}`),
    ...(r.closed.length === 0 ? [] : [
      `${r.closed.length} of these ${r.closed.length === 1 ? 'was' : 'were'} made by others, and here you may change only what you made, so ${nothing} there`,
    ]),
    ...r.marked.map(m => `<bdi>${escapeText(m.name.trim())}</bdi> is ${m.mark} in ${m.elsewhere ? 'one record of this import, so nothing is added from it' : 'this import, so nothing is added'}`),
    ...(r.otherCalendar ? ["Their dates are counted in another calendar than this world's"] : []),
    ...(r.picturesOut.length ? [picturesOutLine(r.picturesOut, s => `<bdi>${escapeText(s)}</bdi>`)] : []),
    ...(r.worldClosed ? ["Only the world's owner may change its own details, so they stay as they are"] : []),
    ...r.ambiguousNames.map(a => `<bdi>${escapeText(a.name)}</bdi> stands ${a.times} times in this import`),
  ];
}

/** How many of those lines are drawn before a press asks for the rest. */
export const FIRST_SAID = 5;

export function saidHtml(r: ImportReport, choice: ConflictResolution): string {
  const lines = saidLines(r, choice);
  if (lines.length === 0) return '';
  return `<ul class="atlas-import-left atlas-import-said" data-role="said">
      ${lines.slice(0, FIRST_SAID).map(l => `<li>${l}</li>`).join('')}
      ${restHtml(lines.length - FIRST_SAID, 'said-rest')}
    </ul>`;
}

const restHtml = (n: number, action: string): string =>
  (n > 0 ? `<li><button type="button" class="atlas-btn-link" data-action="${action}">Show the other ${n.toLocaleString('en')}</button></li>` : '');

/** How many names a list draws before a press asks for the rest. */
export const FIRST_NAMES = 200;

/** Which of the counts that open stand open: what stays as yours into both texts, the links into their names. */
export interface CountsOpen { left: boolean; dropped: boolean; created: boolean }

function openStatHtml(what: keyof CountsOpen, open: boolean, n: number, words: string, look = n ? 'is-warn' : 'is-dim'): string {
  return `<button type="button" class="atlas-import-stat ${look} atlas-import-stat-open" data-action="${what}" aria-expanded="${open}" ${open ? `aria-controls="imp-${what}"` : ''}><b>${n}</b> ${escapeText(words)}<span class="material-symbols-outlined" aria-hidden="true">${open ? 'expand_less' : 'expand_more'}</span></button>`;
}
function openListHtml(what: keyof CountsOpen, lines: readonly string[], total = lines.length): string {
  return `<ul class="atlas-import-left" id="imp-${what}" data-role="${what}">
      ${lines.slice(0, FIRST_NAMES).map(l => `<li>${l}</li>`).join('')}
      ${restHtml(total - FIRST_NAMES, `${what}-rest`)}
    </ul>`;
}

/** Each new one by name and kind, and whom of its kind the world holds under a name like it (`nearNames`). */
export function createdLines(creates: ImportPlan['creates'], near: NearNames | null, from = 0, to = creates.length): string[] {
  return creates.slice(from, to).map(({ type, data }) => {
    const name = typeof data.name === 'string' ? data.name : '';
    return `<bdi>${escapeText(nameOrUnnamed({ type, name }, { start: true }))}</bdi> (${escapeText(typeNameStart(type, { world: null }))})${haveHtml(near ? near(type, name) : [])}`;
  });
}

/** ", a name like yours: Tea flask", or ''. */
export const haveHtml = (here: readonly Element[]): string =>
  (here.length ? `<span class="atlas-import-have">, a name like yours: ${here.map(e => `<bdi>${escapeText(e.name)}</bdi>`).join(', ')}</span>` : '');

/** The row of counts and what stands open under it; the blocks of what stays as yours are mounted into `#imp-left`. */
export function countsHtml(r: ImportReport, open: CountsOpen, created: () => readonly string[] = () => []): string {
  return `
    <div class="atlas-import-preview" aria-live="polite">${countsRowHtml(r, open)}</div>
    ${r.created && open.created ? openListHtml('created', created(), r.created) : ''}
    ${hasLeft(r) && open.left ? '<div class="atlas-import-left-open" id="imp-left" data-role="left"></div>' : ''}
    ${r.droppedLinks.length && open.dropped ? openListHtml('dropped', droppedLines(r.droppedLinks)) : ''}`;
}

/** Something stays as yours, or would if it were not ticked: the count stands, so its list can be closed again. */
const hasLeft = (r: ImportReport): boolean => r.left.length + r.taken.length > 0;

/** The counts themselves, drawn anew with each tick. */
export function countsRowHtml(r: ImportReport, open: CountsOpen): string {
  const left = leftWords(r.left) || `0 ${r.taken.every(l => l.text) ? 'texts' : 'values'} left as yours`;
  const things = r.skippedNew === 1 ? '1 new thing' : `${r.skippedNew} new things`;
  const world = worldFilledWords(r.worldFilled);
  return `
      ${r.created ? openStatHtml('created', open.created, r.created, 'create', '') : '<span class="atlas-import-stat"><b>0</b> create</span>'}
      ${r.added ? `<span class="atlas-import-stat"><b>${r.added}</b> added to</span>` : ''}
      ${r.updated ? `<span class="atlas-import-stat"><b>${r.updated}</b> update</span>` : ''}
      ${world ? `<span class="atlas-import-stat">${escapeText(world)}</span>` : ''}
      ${r.unchanged ? `<span class="atlas-import-stat is-dim"><b>${r.unchanged}</b> unchanged</span>` : ''}
      ${r.skipped ? `<span class="atlas-import-stat is-dim"><b>${r.skipped}</b> skip${r.skippedNew ? `, with ${things} in ${r.skipped === 1 ? 'it' : 'them'}` : ''}</span>` : ''}
      ${r.taken.length ? `<span class="atlas-import-stat"><b>${r.taken.length}</b> ${newWords(r.taken)} taken</span>` : ''}
      ${hasLeft(r) ? openStatHtml('left', open.left, r.left.length, left.replace(/^\d+ /, '')) : ''}
      ${r.invalidRecords ? `<span class="atlas-import-stat is-warn"><b>${r.invalidRecords}</b> invalid</span>` : ''}
      ${r.repeatedIds.length ? `<span class="atlas-import-stat is-warn" data-role="repeated-ids" title="${r.repeatedIds.length === 1 ? 'A record carries the same id as an earlier record in this import. It is kept as an element of its own with a new id, so no text is lost.' : 'Records carry the same id as an earlier record in this import. Each is kept as an element of its own with a new id, so no text is lost.'}">${r.repeatedIds.length === 1 ? '1 repeated id · given a new id' : `${r.repeatedIds.length} repeated ids · each given a new id`}</span>` : ''}
      ${r.droppedLinks.length ? openStatHtml('dropped', open.dropped, r.droppedLinks.length, `link${r.droppedLinks.length === 1 ? '' : 's'} dropped`) : ''}`;
}

/** The press's own words: what is taken in place of yours is said on it. */
export const takeWords = (r: ImportReport): string => (r.taken.length ? ` and take ${r.taken.length} ${newWords(r.taken)}` : '');

/** "new texts", or "new values" where one of them is no text. */
const newWords = (taken: readonly { text: boolean }[]): string => `new ${taken.every(l => l.text) ? 'text' : 'value'}${taken.length === 1 ? '' : 's'}`;

/** What was ticked and stayed all the same: the tick was for a text that is another one now. */
const changedWords = (n: number): string => (n ? ` (${n} changed after you ticked ${n === 1 ? 'it' : 'them'})` : '');

/** How many elements the result line names, and how many fields of each, before it counts. */
const SAID_NAMES = 5;
const SAID_FIELDS = 3;
const capped = (words: readonly string[], most: number): string[] => (words.length > most ? [...words.slice(0, most), `${words.length - most} more`] : [...words]);
/** What an overwrite left, by element and field: it is another one than the review read. */
function sinceWords(left: readonly LeftAsYours[]): string {
  if (left.length === 0) return '';
  const byId = new Map<string, LeftAsYours[]>();
  for (const l of left) byId.set(l.id, [...byId.get(l.id) ?? [], l]);
  const lines = [...byId.values()].map(ls => `${nameOrUnnamed({ type: ls[0].type, name: ls[0].name })}: ${capped(ls.map(l => fieldInLine(l.field)), SAID_FIELDS).join(', ')}`);
  return ` (changed since the review: ${capped(lines, SAID_NAMES).join('; ')})`;
}

/**
 * The merge's result line after its world: "1 created, 1 added to, 1 text left as yours". It counts what
 * the write did, which is more than the review could know when somebody edited in between.
 */
export function mergedWords(r: ImportReport, applied: ApplyResult): string {
  const bits = [`${applied.created} created`];
  if (applied.added) bits.push(`${applied.added} added to`);
  if (applied.updated) bits.push(`${applied.updated} updated`);
  if (applied.unchanged) bits.push(`${applied.unchanged} unchanged`);
  if (applied.skipped) bits.push(`${applied.skipped} skipped`);
  const out = r.unsure.length + r.closed.length + r.marked.filter(m => !m.elsewhere).length;
  if (out) bits.push(`${out} left out`);
  if (applied.worldFilled.length) bits.push(worldFilledWords(applied.worldFilled));
  if (applied.taken.length) bits.push(`${applied.taken.length} ${newWords(applied.taken)} taken`);
  if (applied.left.length) bits.push(leftWords(applied.left) + changedWords(applied.changedSince - applied.leftSince.length) + sinceWords(applied.leftSince));
  return bits.join(', ');
}
