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

/** A piece of a line: plain words, the name, which opens the person's page, or a tie's words, which open the tie's. */
export interface LinePiece { text: string; opens: 'person' | 'tie' | null; id: string }

/** One Character's line, from left to right. */
export interface PersonLine { id: string; pieces: LinePiece[] }

export const lineWhole = (l: PersonLine): string => l.pieces.map(p => p.text).join('');

const plain = (text: string): LinePiece => ({ text, opens: null, id: '' });

/** The words of a tie as they are pressed: the end of the name's own possessive, a colon and the spaces stay outside. */
function pressed(text: string, id: string): LinePiece[] {
  const [, lead, words, trail] = /^((?:'s? |: | )?)(.*?)(\s*)$/su.exec(text)!;
  return [plain(lead), { text: words, opens: 'tie', id }, plain(trail)];
}

export function peopleLines(me: Element, others: readonly Element[], all: readonly Element[]): PersonLine[] {
  const byId = new Map(all.flatMap(e => (e ? [[e.id, e] as const] : [])));
  const ties = tiesOfPerson(all, me.id);
  return others.map(el => {
    const name = (start: boolean): LinePiece => ({ text: nameIn(el, start), opens: 'person', id: el.id });
    const [first, ...rest] = ties.filter(t => t.a === el.id || t.b === el.id).map(t => ({ id: t.id, ...tieAround(t, el.id, byId) }));
    if (!first) return { id: el.id, pieces: [name(true)] };
    const side = (at: 'before' | 'after'): LinePiece[] => (first.word === at ? pressed(first[at], first.id) : [plain(first[at])]);
    // Their name is pressed once: a second word of the two is a clause after the first, whole as its tie says it.
    const more = rest.flatMap(r => [plain('; '), { text: `${r.before}${nameIn(el, r.before === '')}${r.after}`, opens: 'tie' as const, id: r.id }]);
    return { id: el.id, pieces: [...side('before'), name(first.before === ''), ...side('after'), ...more].filter(p => p.text !== '') };
  });
}
