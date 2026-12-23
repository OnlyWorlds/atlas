/**
 * What the Data room's review says of a plan: the choices for what the world already holds, the row of
 * counts, and the names behind a count. Strings only; the room mounts them (`import-room.ts`).
 */
import { humanizeFieldName } from '../core/field-name';
import { escapeText } from '../core/dom-utils';
import { nameOrUnnamed } from '../core/type-words';
import type { ConflictResolution, ImportReport, LeftAsYours } from '../import/types';

export const CONFLICT_CHOICES: ReadonlyArray<{ value: ConflictResolution; label: string; says: string }> = [
  { value: 'add', label: "Add to what's there", says: 'Fills what is empty and joins lists. Where both say something, yours stays.' },
  { value: 'skip', label: 'Keep mine', says: 'Leaves them as they are.' },
  { value: 'overwrite', label: 'Overwrite with imported', says: 'Replaces each field the import has, lists of links too.' },
];

/** How many of the import's records name something the world holds already. */
export function matchedCount(r: ImportReport): number {
  return r.added + r.unchanged + r.updated + r.skipped;
}

export function conflictHtml(r: ImportReport, chosen: ConflictResolution): string {
  const n = matchedCount(r);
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

const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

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

/** One line per element: its name, and the fields of it that stay. */
export function leftLines(left: readonly LeftAsYours[]): string[] {
  const byElement = new Map<string, { name: string; fields: string[] }>();
  for (const l of left) {
    const key = `${l.type}|${l.id}`;
    let line = byElement.get(key);
    if (!line) {
      line = { name: l.type === 'world' ? (l.name || 'This world') : nameOrUnnamed({ type: l.type, name: l.name }, { start: true }), fields: [] };
      byElement.set(key, line);
    }
    const said = l.type === 'world' && l.field === 'image_url' ? 'image' : fieldInLine(l.field);
    if (!line.fields.includes(said)) line.fields.push(said);
  }
  return [...byElement.values()].map(l => `<bdi>${escapeText(l.name)}</bdi>: ${escapeText(l.fields.join(', '))}`);
}

/** How many names a list draws before a press asks for the rest. */
export const FIRST_NAMES = 200;

export function countsHtml(r: ImportReport, leftOpen: boolean): string {
  const left = leftWords(r.left);
  const things = r.skippedNew === 1 ? '1 new thing' : `${r.skippedNew} new things`;
  const world = worldFilledWords(r.worldFilled);
  const lines = left && leftOpen ? leftLines(r.left) : [];
  return `
    <div class="atlas-import-preview">
      <span class="atlas-import-stat"><b>${r.created}</b> create</span>
      ${r.added ? `<span class="atlas-import-stat"><b>${r.added}</b> added to</span>` : ''}
      ${r.updated ? `<span class="atlas-import-stat"><b>${r.updated}</b> update</span>` : ''}
      ${world ? `<span class="atlas-import-stat">${escapeText(world)}</span>` : ''}
      ${r.unchanged ? `<span class="atlas-import-stat is-dim"><b>${r.unchanged}</b> unchanged</span>` : ''}
      ${r.skipped ? `<span class="atlas-import-stat is-dim"><b>${r.skipped}</b> skip${r.skippedNew ? `, with ${things} in ${r.skipped === 1 ? 'it' : 'them'}` : ''}</span>` : ''}
      ${left ? `<button type="button" class="atlas-import-stat is-warn atlas-import-stat-open" data-action="left" aria-expanded="${leftOpen}" ${leftOpen ? 'aria-controls="imp-left"' : ''}><b>${r.left.length}</b> ${escapeText(left.replace(/^\d+ /, ''))}<span class="material-symbols-outlined" aria-hidden="true">${leftOpen ? 'expand_less' : 'expand_more'}</span></button>` : ''}
      ${r.invalidRecords ? `<span class="atlas-import-stat is-warn"><b>${r.invalidRecords}</b> invalid</span>` : ''}
      ${r.repeatedIds.length ? `<span class="atlas-import-stat is-warn" data-role="repeated-ids" title="${r.repeatedIds.length === 1 ? 'A record carries the same id as an earlier record in this import. It is kept as an element of its own with a new id, so no text is lost.' : 'Records carry the same id as an earlier record in this import. Each is kept as an element of its own with a new id, so no text is lost.'}">${r.repeatedIds.length === 1 ? '1 repeated id · given a new id' : `${r.repeatedIds.length} repeated ids · each given a new id`}</span>` : ''}
      ${r.droppedLinks.length ? `<span class="atlas-import-stat is-warn" title="Links to elements found neither in this import nor in the world. The connection is dropped; each element is still created.">${r.droppedLinks.length} link${r.droppedLinks.length === 1 ? '' : 's'} dropped</span>` : ''}
    </div>
    ${lines.length ? `<ul class="atlas-import-left" id="imp-left" data-role="left">
      ${lines.slice(0, FIRST_NAMES).map(l => `<li>${l}</li>`).join('')}
      ${lines.length > FIRST_NAMES ? `<li><button type="button" class="atlas-btn-link" data-action="left-rest">Show the other ${lines.length - FIRST_NAMES}</button></li>` : ''}
    </ul>` : ''}`;
}

/** The merge's result line after its world: "1 created, 1 added to, 1 text left as yours". */
export function mergedWords(r: ImportReport, applied: { created: number; updated: number; added: number }): string {
  const bits = [`${applied.created} created`];
  if (applied.added) bits.push(`${applied.added} added to`);
  if (applied.updated) bits.push(`${applied.updated} updated`);
  if (r.unchanged) bits.push(`${r.unchanged} unchanged`);
  if (r.skipped) bits.push(`${r.skipped} skipped`);
  if (r.worldFilled.length) bits.push(worldFilledWords(r.worldFilled));
  if (r.left.length) bits.push(leftWords(r.left));
  return bits.join(', ');
}
