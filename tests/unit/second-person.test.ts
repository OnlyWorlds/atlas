/** The other Characters in the first one's box on Home, their rules: when another is offered, who is listed and in what words, and a word said of somebody who isn't made yet. */
import { describe, expect, it } from 'vitest';
import type { Element, WorldRegistryEntry } from '../../src/core/types';
import { lineWhole, peopleLines } from '../../src/core/second-person';
import { othersOf, tieBarOfNew, tieRelation } from '../../src/core/tie-line';

const ID = (n: number) => `0698dddd-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, name: string, extra: Record<string, unknown> = {}): Element =>
  ({ id: ID(n), type, name, local_updated_at: `2026-12-29T10:${String(n).padStart(2, '0')}:00Z`, ...extra }) as unknown as Element;
const local = { id: 'w', name: 'W', state: 'local-only' } as WorldRegistryEntry;
const none = (): boolean => false;

const odile = mk(1, 'character', 'Odile Marsh');
const bram = mk(2, 'character', 'Bram Tolley');
const ares = mk(3, 'character', 'Ares');
let next = 20;
const written = (me: Element, other: Element, word: string, extra: Record<string, unknown> = {}): Element =>
  ({ ...tieRelation(me, other, word), id: ID(next++), type: 'relation', ...extra }) as unknown as Element;
const lines = (...rels: Element[]): string[] => peopleLines(odile, [bram, ares], [odile, bram, ares, ...rels]).map(lineWhole);
const pieces = (...rels: Element[]) => peopleLines(odile, [bram], [odile, bram, ...rels])[0].pieces;
/** What stands before the name, the name, and what stands after it. */
const parts = (rel: Element) => {
  const all = pieces(rel);
  const at = all.findIndex(p => p.opens === 'person');
  const text = (some: typeof all): string => some.map(p => p.text).join('');
  return [text(all.slice(0, at)), all[at].text, text(all.slice(at + 1))];
};
const pressedIn = (...rels: Element[]) => pieces(...rels).filter(p => p.opens === 'tie').map(p => [p.text, p.id]);

describe('when another is offered', () => {
  it('in a small world, alone in it too; the others the last touched first', () => {
    expect(othersOf(odile, [odile], local, none)).toEqual([]);
    expect(othersOf(odile, [odile, bram, ares, mk(4, 'location', 'Quay')], local, none)!.map(e => e.name)).toEqual(['Ares', 'Bram Tolley']);
  });
  it('up to twelve elements, and not at thirteen', () => {
    const things = Array.from({ length: 12 }, (_, i) => mk(10 + i, 'object', `Thing ${i}`));
    expect(othersOf(odile, [odile, ...things.slice(0, 11)], local, none)).toEqual([]);
    expect(othersOf(odile, [odile, ...things], local, none)).toBeNull();
  });
  it('not where nothing may be added, on another kind, or on one that is proposed or only kept here', () => {
    const viewer = { id: 'w', name: 'W', state: 'api-linked', api: { read_only: true } } as unknown as WorldRegistryEntry;
    expect(othersOf(odile, [odile], viewer, none)).toBeNull();
    const quay = mk(4, 'location', 'Quay');
    expect(othersOf(quay, [quay], local, none)).toBeNull();
    const doubt = mk(5, 'character', 'Doubt', { x_review_proposed: { by: 'm1' } });
    expect(othersOf(doubt, [doubt], local, none)).toBeNull();
    expect(othersOf(odile, [odile], local, () => true)).toBeNull();
  });
  it('to somebody who only contributes', () => {
    const contributor = { id: 'w', name: 'W', state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as unknown as WorldRegistryEntry;
    expect(othersOf({ ...odile, created_by: null } as unknown as Element, [odile, bram], contributor, none)).toHaveLength(1);
  });
});

describe('what a line says', () => {
  it('somebody tied in the words of the page, everybody else by name alone', () => {
    expect(lines(written(bram, odile, 'late husband\'s brother'))).toEqual(['Bram Tolley is Odile Marsh\'s late husband\'s brother', 'Ares']);
  });
  it('the name apart from the words, whichever side it was said from', () => {
    expect(parts(written(bram, odile, 'debtor'))).toEqual(['', 'Bram Tolley', ' is Odile Marsh\'s debtor']);
    expect(parts(written(odile, bram, 'debtor'))).toEqual(['Odile Marsh is ', 'Bram Tolley', '\'s debtor']);
    expect(parts(written(odile, bram, 'in debt to'))).toEqual(['Odile Marsh is in debt to ', 'Bram Tolley', '']);
    expect(parts(written(odile, bram, 'the one who sold him the boat, and never said'))).toEqual(['Odile Marsh is ', 'Bram Tolley', '\'s one who sold him the boat, and never said']);
    // A word that begins with the very name it leads on to.
    expect(parts(written(odile, bram, 'Bram Tolley\'s sister, or close to'))).toEqual(['Odile Marsh is ', 'Bram Tolley', '\'s Bram Tolley\'s sister, or close to']);
    expect(parts(written(odile, bram, 'Bram Tolley fan, close to')).join('')).toBe('Odile Marsh is Bram Tolley\'s Bram Tolley fan, close to');
  });
  it('a word of the two together, and a marriage', () => {
    expect(parts(written(bram, odile, 'rival', { name: 'Rivalry', subtype: 'Rivalry' }))).toEqual(['', 'Bram Tolley', ': Rivalry with Odile Marsh']);
    expect(parts(written(bram, odile, 'x', { name: 'In league with', subtype: 'In league with' }))).toEqual(['In league with: ', 'Bram Tolley', ' and Odile Marsh']);
    expect(parts(written(odile, bram, 'x', { name: 'In league with', subtype: 'In league with' }))).toEqual(['In league with: Odile Marsh and ', 'Bram Tolley', '']);
    const wed = { id: ID(90), type: 'relation', name: 'Marriage of Odile Marsh and Bram Tolley', supertype: 'Kinship', subtype: 'Marriage', characters: [ID(1), ID(2)] } as unknown as Element;
    expect(parts(wed)).toEqual(['', 'Bram Tolley', ' is married to Odile Marsh']);
    expect(parts(written(odile, bram, 'wife')).join('')).toBe('Odile Marsh is Bram Tolley\'s wife');
  });
  it('a tie\'s words are pressed for its own page, once a tie, without the name or what belongs to it', () => {
    for (const [rel, words] of [
      [written(bram, odile, 'oldest friend'), 'is Odile Marsh\'s oldest friend'],
      [written(odile, bram, 'debtor'), 'debtor'],
      [written(odile, bram, 'in debt to'), 'Odile Marsh is in debt to'],
      [written(bram, odile, 'rival', { name: 'Rivalry', subtype: 'Rivalry' }), 'Rivalry with Odile Marsh'],
      [written(bram, odile, 'x', { name: 'In league with', subtype: 'In league with' }), 'In league with:'],
    ] as const) expect(pressedIn(rel)).toEqual([[words, rel.id]]);
    const [one, two] = [written(bram, odile, 'brother'), written(odile, bram, 'debtor')];
    expect(pressedIn(one, two)).toEqual([['is Odile Marsh\'s brother', one.id], ['Odile Marsh is Bram Tolley\'s debtor', two.id]]);
    expect(pieces()).toEqual([{ text: 'Bram Tolley', opens: 'person', id: bram.id }]);
    // A name that takes the apostrophe alone.
    const other = written(odile, ares, 'debtor');
    expect(peopleLines(odile, [ares], [odile, ares, other])[0].pieces.map(p => p.text)).toEqual(['Odile Marsh is ', 'Ares', '\' ', 'debtor']);
  });
  it('two words of one pair in one line, the name pressed once', () => {
    expect(lines(written(bram, odile, 'brother'), written(odile, bram, 'debtor'))[0]).toBe('Bram Tolley is Odile Marsh\'s brother; Odile Marsh is Bram Tolley\'s debtor');
  });
  it('somebody tied only to another says so, and each tie is said once', () => {
    // The stranger's: a son of the younger sister, on the elder one's card.
    expect(lines(written(ares, odile, 'sister'), written(bram, ares, 'son, and nobody knows'))).toEqual(['Bram Tolley is Ares\' son, and nobody knows', 'Ares is Odile Marsh\'s sister']);
    expect(lines(written(bram, ares, 'son'))).toEqual(['Bram Tolley is Ares\' son', 'Ares']);
    expect(lines(written(ares, bram, 'father'))).toEqual(['Bram Tolley', 'Ares is Bram Tolley\'s father']);
    // The other one's line is taken by their own tie to the box's: then it stands here.
    expect(lines(written(ares, odile, 'sister'), written(ares, bram, 'mother'))[0]).toBe('Ares is Bram Tolley\'s mother');
  });
  it('nothing the world doesn\'t say: a proposed Relation, one with somebody else, one with a name of its own', () => {
    for (const rel of [
      written(bram, odile, 'brother', { x_review_proposed: { by: 'm1' } }),
      written(bram, odile, 'brother', { characters: [ID(1), ID(3)] }),
      written(bram, odile, 'brother', { name: 'How Bram came aboard' }),
    ]) expect(lines(rel)).toEqual(['Bram Tolley', 'Ares']);
  });
  it('somebody without a name', () => {
    const blank = mk(2, 'character', '');
    expect(lineWhole(peopleLines(odile, [blank], [odile, blank, written(blank, odile, 'brother')])[0])).toBe('The unnamed character is Odile Marsh\'s brother');
  });
});

describe('a word for somebody who isn\'t made yet', () => {
  const [mother, father] = [mk(6, 'character', 'Ines'), mk(7, 'character', 'Per')];
  const family = [odile, bram, mother, father, written(mother, odile, 'mother'), written(father, odile, 'father')];
  it('a third parent can\'t be said', () => {
    expect(tieBarOfNew(family, 'Bo', odile, 'mother')).toBe('Odile Marsh has two parents already.');
    expect(tieBarOfNew(family, '', odile, 'father')).toBe('Odile Marsh has two parents already.');
  });
  it('a child, a husband, a parent of somebody with one, and any other word can', () => {
    for (const w of ['son', 'husband', 'brother', 'the one, they say, who knew']) expect(tieBarOfNew(family, 'Bo', odile, w), w).toBeNull();
    expect(tieBarOfNew(family.slice(0, 5), 'Bo', odile, 'father')).toBeNull();
    // Of the same name as somebody who is that already.
    expect(tieBarOfNew(family, 'Ines', bram, 'mother')).toBeNull();
  });
});
