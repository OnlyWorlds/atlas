/**
 * The other Characters of a small world as the first one's box on Home says them (Atlas 1.151.0), pure: a line
 * each, somebody tied to this one in the words of their page (`core/tie-line.ts`), everybody else by name alone.
 * Who they are, and whether another is offered at all, is `othersOf`; `middle/home-three-second.ts` draws them.
 */
import type { Element } from './types';
import { nameIn } from './strand-ties';
import { tieAround, tiesOfPerson } from './tie-line';

/** At most this many lines before "+2 more". */
export const PEOPLE_SHOWN = 4;

/** One Character's line: their name, which is pressed, and what stands around it. */
export interface PersonLine { id: string; name: string; before: string; after: string }

export const lineWhole = (l: PersonLine): string => `${l.before}${l.name}${l.after}`;

export function peopleLines(me: Element, others: readonly Element[], all: readonly Element[]): PersonLine[] {
  const byId = new Map(all.flatMap(e => (e ? [[e.id, e] as const] : [])));
  const ties = tiesOfPerson(all, me.id);
  return others.map(el => {
    const said = ties.filter(t => t.a === el.id || t.b === el.id).map(t => tieAround(t, el.id, byId));
    const [first, ...rest] = said;
    const before = first?.before ?? '';
    // Their name is pressed once: a second word of the two is a clause after the first.
    const more = rest.map(r => `; ${r.before}${nameIn(el, r.before === '')}${r.after}`).join('');
    return { id: el.id, name: nameIn(el, before === ''), before, after: `${first?.after ?? ''}${more}` };
  });
}
