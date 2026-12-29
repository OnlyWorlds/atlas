/** A plain tie (core/plain-tie.ts): which Relation is a line between two Characters, its word, and what the line says. */
import { describe, expect, it } from 'vitest';
import type { Element } from '../../src/core/types';
import { drawnWord, headOf, lineText, lineWords, plainTiesOf, tieSaid, tiesByPair, WORD_DRAWN, pairKey, nameWithin, tieName } from '../../src/core/plain-tie';
import { kinRelation } from '../../src/core/family';

const ID = (n: number) => `0698cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, extra: Record<string, unknown> = {}): Element =>
  ({ id: ID(n), type, name: `${type} ${n}`, ...extra }) as unknown as Element;

const joren = mk(1, 'character', { name: 'Joren Oske' });
const marit = mk(2, 'character', { name: 'Marit Oske' });
const third = mk(3, 'character', { name: 'Ebba Lind' });
const place = mk(4, 'location', { name: 'Harbour' });
const people = [joren, marit, third, place];
const rel = (extra: Record<string, unknown>, n = 10): Element =>
  mk(n, 'relation', { supertype: 'brother', actor: ID(1), characters: [ID(2)], ...extra });
const ties = (...more: Element[]) => plainTiesOf([...people, ...more]);

describe('which Relation is a plain tie', () => {
  it('one with an actor and one other Character, and a word', () => {
    expect(ties(rel({}))).toEqual([{ id: ID(10), a: ID(1), b: ID(2), word: 'brother', directed: true, oneWay: true }]);
  });

  it('one that lists the two and has no actor, a marriage among them', () => {
    const marriage = mk(10, 'relation', kinRelation('marriage', joren, marit) as Record<string, unknown>);
    expect(ties(marriage)).toEqual([{ id: ID(10), a: ID(1), b: ID(2), word: 'Marriage', directed: false, oneWay: false }]);
  });

  it('the actor listed among the characters too is still two people, the actor first', () => {
    expect(ties(rel({ actor: ID(2), characters: [ID(1), ID(2)] }))).toMatchObject([{ a: ID(2), b: ID(1) }]);
  });

  it('not one whose links are in a shape the reader does not read, wherever they stand', () => {
    // The reader draws no link from these, so the Web has no line to put a word on.
    expect(ties(rel({ actor: { id: ID(1), name: 'Joren Oske' }, characters: [{ id: ID(2), name: 'Marit Oske' }] }))).toEqual([]);
    expect(ties(rel({ locations: [{ id: ID(4), name: 'Harbour' }] }))).toEqual([]);
    expect(ties(rel({ actor: { id: ID(3), name: 'Ebba Lind' }, characters: [ID(1), ID(2)] }))).toEqual([]);
    expect(ties(rel({ objects: [ID(77)] }))).toEqual([]);
  });

  it('its word is the subtype, else the supertype, on one line', () => {
    expect(ties(rel({ supertype: 'Kinship', subtype: ' half\n brother ' }))[0].word).toBe('half brother');
    expect(ties(rel({ supertype: 'old friend', subtype: '  ' }))[0].word).toBe('old friend');
  });

  it('the word its name holds comes first, said of whom the name says it, while both names are as they were', () => {
    const son = (name: string): Element => rel({ name, supertype: 'Kinship', subtype: 'Parent', actor: ID(2), characters: [ID(1)] });
    expect(ties(son('Joren Oske, son of Marit Oske'))).toEqual([{ id: ID(10), a: ID(1), b: ID(2), word: 'son', directed: true, oneWay: true }]);
    // Somebody renamed since, or a name of another making: the fields say it, of the actor.
    expect(ties(son('Joren, son of Marit Oske'))).toEqual([{ id: ID(10), a: ID(2), b: ID(1), word: 'Parent', directed: true, oneWay: true }]);
    expect(ties(son('Joren Oske,  of Marit Oske'))[0].word).toBe('Parent');
    // A name alone is a word too.
    expect(ties(rel({ name: 'Joren Oske, rival of Marit Oske', supertype: undefined, actor: undefined, characters: [ID(2), ID(1)] })))
      .toEqual([{ id: ID(10), a: ID(1), b: ID(2), word: 'rival', directed: true, oneWay: false }]);
  });

  it('a word that leads on by itself stands in the name without "of", and is read back whole', () => {
    const named = (name: string, subtype: string) => ties(rel({ name, supertype: 'Personal', subtype }))[0];
    expect(tieName(joren, marit, 'in debt to')).toBe('Joren Oske, in debt to Marit Oske');
    expect(named('Joren Oske, in debt to Marit Oske', 'in debt to')).toMatchObject({ a: ID(1), word: 'in debt to' });
    expect(named('Marit Oske, in love with Joren Oske', 'x')).toMatchObject({ a: ID(2), word: 'in love with' });
    // An "of" is the name's, unless it was typed.
    expect(named('Joren Oske, in front of Marit Oske', 'in front of').word).toBe('in front of');
    expect(named('Joren Oske, heir of Marit Oske', 'x').word).toBe('heir');
    // Two names with no such word between them say nothing.
    expect(named('Joren Oske, the friend Marit Oske', 'rival').word).toBe('rival');
    expect(named('Joren Oske, of Marit Oske', 'rival').word).toBe('rival');
  });

  it('two of one name: the name can\'t tell whom it means, so the fields do', () => {
    const elder = mk(1, 'character', { name: 'John' });
    const younger = mk(2, 'character', { name: 'John' });
    const r = rel({ name: 'John, son of John', supertype: 'Kinship', subtype: 'Parent', actor: ID(1), characters: [ID(2)] });
    expect(plainTiesOf([elder, younger, r])).toMatchObject([{ a: ID(1), b: ID(2), word: 'Parent' }]);
  });

  it.each([
    ['of three', rel({ characters: [ID(2), ID(3)] })],
    ['of one', rel({ characters: [] })],
    ['with itself', rel({ characters: [ID(1)] })],
    ['with a Location on it', rel({ locations: [ID(4)] })],
    ['with a third Character in another field', rel({ x_lens_leads_to: [ID(3)] })],
    ['with one of the two named in another field as well', rel({ x_lens_leads_to: [ID(2)] })],
    ['without a word', rel({ supertype: ' ' })],
    ['with a domain and no word', rel({ supertype: 'Personal' })],
    ['with the other domain and no word', rel({ supertype: 'kinship', subtype: ' ' })],
    ['with a word that is no text', rel({ supertype: 7 })],
    ['proposed', rel({ x_review_proposed: { by: 'm1' } })],
    ['hidden', rel({ hidden: true })],
    ['a room keeps', rel({ supertype: 'Take', x_room_of: ID(99) })],
  ])('not one %s', (_what, r) => {
    expect(ties(r)).toEqual([]);
  });

  it('not one something links to', () => {
    // A page that has the Relation among its cards, which only Atlas reads.
    expect(ties(rel({}), mk(11, 'narrative', { atlas_page_refs: [ID(10)] }))).toEqual([]);
    expect(ties(rel({}), mk(11, 'narrative', { relations: [ID(10)] }))).toEqual([]);
  });

  it('a damaged file in the world stops nothing', () => {
    expect(plainTiesOf([null as unknown as Element, ...people, rel({})])).toHaveLength(1);
  });

  it('read once for each elements array', () => {
    const world = [...people, rel({})];
    expect(plainTiesOf(world)).toBe(plainTiesOf(world));
  });
});

describe('what a line says', () => {
  const at = (n: number, day: number, word: string, extra: Record<string, unknown> = {}): Element =>
    ({ ...rel({ supertype: word, ...extra }), id: `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`, created_at: `2026-05-0${day}T10:00:00Z` }) as unknown as Element;

  it('several between the same two are one line, in the order they were made, whoever is the actor', () => {
    const list = tiesByPair(ties(at(1, 3, 'rival'), at(2, 1, 'brother'), at(3, 2, 'debtor', { actor: ID(2), characters: [ID(1)] })));
    expect([...list.keys()]).toEqual([pairKey(ID(2), ID(1))]);
    expect(list.get(pairKey(ID(1), ID(2)))!.map(t => t.word)).toEqual(['brother', 'debtor', 'rival']);
  });

  it('three words at most, then how many more', () => {
    const five = ties(...[1, 2, 3, 4, 5].map(d => at(d, d, `word ${d}`)));
    expect(lineWords(five).shown.map(t => t.word)).toEqual(['word 1', 'word 2', 'word 3']);
    expect(lineWords(five).more).toBe(2);
    expect(lineWords(five.slice(0, 3)).more).toBe(0);
  });

  it('a long word is cut, by whole characters', () => {
    expect(drawnWord('brother')).toBe('brother');
    const cut = drawnWord('🗝'.repeat(60));
    expect([...cut]).toHaveLength(WORD_DRAWN);
    expect(cut.endsWith('🗝…')).toBe(true);
  });

  it('said whole with both names: which way it goes, where it goes one way', () => {
    const said = (r: Element, ...who: Element[]): string => {
      const world = [...(who.length ? who : people), r];
      return tieSaid(plainTiesOf(world)[0], nameWithin(new Map(world.map(e => [e.id, e]))));
    };
    expect(said(rel({}))).toBe('Joren Oske, brother of Marit Oske');
    expect(said(rel({ supertype: 'in debt to' }))).toBe('Joren Oske, in debt to Marit Oske');
    expect(said(rel({ supertype: 'rival' }))).toBe('Rival: Joren Oske and Marit Oske');
    expect(said(rel({}), mk(1, 'character', { name: '' }), marit)).toMatch(/^The unnamed character, brother of Marit Oske$/);
  });
});

describe('which way a line goes', () => {
  const read = (...r: Element[]) => { const t = ties(...r); const to = headOf(t); return { to, words: t.map(x => lineText(x, to)) }; };
  const back = { actor: ID(2), characters: [ID(1)] };

  it('to the other, with "of", unless the word leads on by itself', () => {
    expect(read(rel({ supertype: 'debtor' }))).toEqual({ to: ID(2), words: ['debtor of'] });
    for (const w of ['in debt to', 'Friend of', 'in love with']) expect(read(rel({ supertype: w }))).toEqual({ to: ID(2), words: [w] });
    // Only a whole word at its end leads on.
    expect(read(rel({ supertype: 'proof' }))).toEqual({ to: ID(2), words: ['proof of'] });
  });

  it('neither way for a word as true of the one as of the other, a marriage, and two without an actor', () => {
    const wed = { ...rel({}), ...kinRelation('marriage', joren, marit), name: 'Joren Oske, husband of Marit Oske' } as Element;
    for (const [r, word] of [[rel({ supertype: 'Old Friend' }), 'Old Friend'], [wed, 'husband'], [rel({ actor: undefined, characters: [ID(1), ID(2)] }), 'brother']] as const) {
      expect(read(r)).toEqual({ to: null, words: [word] });
    }
  });

  it('as the sentence in its name goes, not as its actor stands', () => {
    const son = rel({ name: 'Joren Oske, son of Marit Oske', supertype: 'Kinship', subtype: 'Parent', ...back });
    expect(read(son)).toEqual({ to: ID(2), words: ['son of'] });
  });

  it('two the same way keep the head, a both-ways word beside one too; two different ways have none, and no "of"', () => {
    expect(read(rel({ supertype: 'brother' }), rel({ supertype: 'friend' }, 11), rel({ supertype: 'debtor' }, 12))).toEqual({ to: ID(2), words: ['brother of', 'friend', 'debtor of'] });
    expect(read(rel({ supertype: 'debtor' }), rel({ supertype: 'heir', ...back }, 11))).toEqual({ to: null, words: ['debtor', 'heir'] });
  });
});
