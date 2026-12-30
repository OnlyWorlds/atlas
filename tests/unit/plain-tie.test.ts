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
/** A Relation named as the line on a Character's page names one, unless `extra` says otherwise. */
const rel = (extra: Record<string, unknown>, n = 10): Element => {
  const r = { supertype: 'brother', actor: ID(1), characters: [ID(2)], ...extra } as Record<string, unknown>;
  const [a, b] = r.actor === ID(2) ? [marit, joren] : [joren, marit];
  return mk(n, 'relation', { name: tieName(a, b, String(r.subtype ?? r.supertype)), ...r });
};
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
    expect(ties(rel({ name: '', supertype: 'Kinship', subtype: ' half\n brother ' }))[0].word).toBe('half brother');
    expect(ties(rel({ name: '', supertype: 'old friend', subtype: '  ' }))[0].word).toBe('old friend');
  });

  describe('its name says nothing but the tie', () => {
    const debt = (name: string | undefined, more: Record<string, unknown> = {}) => ties(rel({ name, supertype: 'Economic', subtype: 'Debt', ...more }));
    const kin = (name: string, subtype: string, more: Record<string, unknown> = {}) => ties(rel({ name, supertype: 'Kinship', subtype, ...more }));
    const ofMarit = { actor: ID(2), characters: [ID(1)] };

    it.each([
      'Anders works off his debt to Britta', 'Joren Oske works off his debt to Marit Oske', 'Joren Oske, deep in debt to Marit Oske',
      'The debt', 'Debt of honour', 'Joren Oske, the debt of', ', Debt of Marit Oske', 'Joren Oske, Debt Marit Oske',
    ])('a name of its own is a dot: "%s"', name => { expect(debt(name)).toEqual([]); });

    it('a sentence about a marriage or a family is one too, though it holds a family word', () => {
      for (const name of ['Anders and Britta, the marriage of hill and harbour', 'Joren Oske, son of Marit Oske']) expect(kin(name, 'Marriage')).toEqual([]);
      expect(kin('Anders and his taken son Nils', 'Parent')).toEqual([]);
      expect(kin('Joren Oske, wife of Marit Oske', 'Parent')).toEqual([]);
      // A family word has a place of its own to be kept, but on the family tree's two shapes.
      expect(kin('Joren Oske, son of Marit Oske', 'Blood')).toEqual([]);
    });

    it.each([
      ['Marriage of Joren and Marit, which ended the feud of ridge and crag', 'Kinship', 'Marriage'], ['Marriage of convenience and regret', 'Kinship', 'Marriage'],
      ['Marriage of Joren Oske and Marit Oske, which ended the feud', 'Kinship', 'Marriage'],
      ['Joren, father of ten, and the son he never named', 'Kinship', 'Parent'], ['Joren Oske, father of ten, and the son he never named', 'Kinship', 'Parent'],
      ['A long winter, debt of honour and blood', 'Economic', 'debt'], ['How it came to blows: rivalry', 'Personal', 'rivalry'],
      ['The Pact of Salt, alliance of two broken houses', 'Political', 'alliance'], ['The Harbour, rival of the sea', 'Personal', 'rival'], ['Back to the beginning: friendship', 'Personal', 'friendship'],
      // The form after a colon is a sentence's; one word there is a title.
      ['The Voyage to Syra: friendship', 'Personal', 'friendship'],
    ])('nor where what stands for the two names could be no two people: "%s"', (name, supertype, subtype) => {
      expect(ties(rel({ name, supertype, subtype }))).toEqual([]);
    });

    it('older names are read as names: one long beside one of today\'s, or two that are brief; and the Family tab\'s', () => {
      const debtor = (name: string) => ties(rel({ name, supertype: 'Personal', subtype: 'debtor' }));
      for (const name of ['Joren Oske, debtor of The Old Woman Who Mends Nets and Talks', 'Jo of the Quay, debtor of Marit Oske', 'Jo the Younger, debtor of The Net Mender', 'joren oske, debtor of bell hooks', '約翰, debtor of 瑪麗']) expect(debtor(name), name).toMatchObject([{ a: ID(1), b: ID(2), word: 'debtor' }]);
      const wed = (name: string) => ties(rel({ name, supertype: 'Kinship', subtype: 'Marriage' }));
      for (const name of ['Marriage of Joren Oske and Marit Oske', 'Marriage of Jo and Marit Oske', 'Marriage of Jo and Mar']) expect(wed(name), name).toMatchObject([{ word: 'Marriage', directed: false }]);
    });

    it('a name with a family word of its own in it is not taken apart there', () => {
      const [x, y] = [mk(1, 'character', { name: 'Ann, son of Bo' }), mk(2, 'character', { name: 'Joren Oske' })];
      for (const word of ['mother', 'son']) {
        const [actor, child] = word === 'son' ? [ID(2), ID(1)] : [ID(1), ID(2)];
        const r = rel({ name: tieName(x, y, word), supertype: 'Kinship', subtype: 'Parent', actor, characters: [child] });
        expect(plainTiesOf([x, y, r])).toMatchObject([{ a: ID(1), b: ID(2), word }]);
      }
    });

    it('the bare word, in either case, or no name: the word of the two together', () => {
      const bare = { id: ID(10), a: ID(1), b: ID(2), word: 'Debt', directed: false, oneWay: false };
      for (const name of ['Debt', ' debt ', 'ECONOMIC', '', undefined]) expect(debt(name)).toEqual([bare]);
      // A Parent by itself still says whose: the actor's.
      expect(kin('Parent', 'Parent', ofMarit)).toEqual([{ id: ID(10), a: ID(2), b: ID(1), word: 'Parent', directed: true, oneWay: true }]);
      expect(kin('Parent', 'Parent', { actor: undefined, characters: [ID(1), ID(2)] })[0].directed).toBe(false);
    });

    it('the names the Family tab gives', () => {
      expect(ties(mk(10, 'relation', kinRelation('parent', joren, marit) as Record<string, unknown>))).toMatchObject([{ a: ID(2), b: ID(1), word: 'parent', oneWay: true }]);
      expect(ties(mk(10, 'relation', kinRelation('marriage', joren, marit) as Record<string, unknown>))).toMatchObject([{ word: 'Marriage', directed: false }]);
      expect(debt('Marriage of Joren Oske and Marit Oske')).toEqual([]);
    });

    it('what is written into it leaves it a line: a description, dates, a picture, a field of one\'s own', () => {
      const more = { description: 'Forty marks for the scale, and nobody is to know.', background: 'Old', start_date: 12, end_date: 14, intensity: 80, image_url: 'https://x.y/z.png', x_sum: '40', atlas_aliases: ['The scale'] };
      expect(ties(rel({ supertype: 'Personal', subtype: 'debtor', ...more }))).toHaveLength(1);
      expect(debt('', more)).toHaveLength(1);
    });

    it('said of the first in it, whoever the actor is, and in the word it was typed in', () => {
      expect(kin('Joren Oske, son of Marit Oske', 'Parent', ofMarit)).toEqual([{ id: ID(10), a: ID(1), b: ID(2), word: 'son', directed: true, oneWay: true }]);
      expect(debt('Joren Oske, debt of Marit Oske', ofMarit)).toMatchObject([{ a: ID(1), b: ID(2), word: 'debt' }]);
      expect(kin('Joren Oske, the wife of Marit Oske', 'Marriage', { actor: undefined, characters: [ID(1), ID(2)] })).toMatchObject([{ word: 'the wife', directed: true, oneWay: false }]);
    });

    it('a sentence stands after the two, and is read back from there, whoever was renamed', () => {
      const word = 'late husband\'s brother, who was steering the night he drowned';
      const name = 'Joren Oske to Marit Oske: ' + word;
      expect(tieName(joren, marit, word)).toBe(name);
      const read = (n: string, more: Record<string, unknown> = {}) => ties(rel({ name: n, supertype: 'Personal', subtype: word, ...more }));
      const tie = { id: ID(10), a: ID(1), b: ID(2), word, directed: true, oneWay: true };
      expect(read(name)).toEqual([tie]);
      // The name says of whom, before the actor does; renamed, the actor.
      expect(read(name, ofMarit)).toEqual([tie]);
      expect(read(`Jo to Mar: ${word}`)).toEqual([tie]);
      expect(read(`Joren Oske to Mar: ${word}`, ofMarit)).toEqual([tie]);
      for (const own of [`Joren Oske: ${word}`, `Joren Oske to Marit Oske: ${word}!`, `Joren Oske to Marit Oske: the night he drowned`, ` to Marit Oske: ${word}`]) expect(read(own), own).toEqual([]);
      const t = read(name)[0];
      // No "of" after a sentence, and the head all the same.
      expect([headOf([t]), lineText(t, ID(2), drawnWord)]).toEqual([ID(2), 'late husband\'s brother…']);
      expect(tieSaid(t, nameWithin(new Map(people.map(e => [e.id, e]))))).toBe(name);
    });

    it('a name with a "to" or a colon of its own in it', () => {
      const [x, y] = [mk(1, 'character', { name: 'Heir to the throne' }), mk(2, 'character', { name: 'Ares: god to some' })];
      const word = 'brother, by all accounts';
      const r = rel({ name: tieName(x, y, word), supertype: 'Personal', subtype: word, ...ofMarit });
      expect(plainTiesOf([x, y, r])).toMatchObject([{ a: ID(1), b: ID(2), word }]);
    });

    it('a clause is a sentence, however short, and one named before that was known is still read', () => {
      const word = 'customer he never saw';
      expect(tieName(joren, marit, word)).toBe(`Joren Oske to Marit Oske: ${word}`);
      for (const name of [tieName(joren, marit, word), `Joren Oske, ${word} of Marit Oske`]) expect(ties(rel({ name, supertype: 'Personal', subtype: word })), name).toMatchObject([{ word, directed: true }]);
    });
    it('of two readings of a sentence\'s name, the one with the names of today', () => {
      const [x, y] = [mk(1, 'character', { name: 'Heir to Syra' }), mk(2, 'character', { name: 'Ares Oske' })];
      const word = 'steered, that night';
      expect(plainTiesOf([x, y, rel({ name: tieName(x, y, word), supertype: 'Personal', subtype: word, ...ofMarit })])).toMatchObject([{ a: ID(1), b: ID(2), word }]);
    });

    it('is never longer than OnlyWorlds takes: the two names are cut, never the word', () => {
      const word = `${'w'.repeat(125)}, x`;
      for (const [a, b] of [['A'.repeat(200), 'B'.repeat(200)], ['Al', 'B'.repeat(255)], ['A'.repeat(255), 'Bo'], ['the keeper of all the scales, '.repeat(6), 'the mender of all the nets, '.repeat(6)]]) {
        for (const w of [word, 'debtor']) {
          const [x, y] = [mk(1, 'character', { name: a }), mk(2, 'character', { name: b })];
          const name = tieName(x, y, w);
          expect([...name].length).toBeLessThanOrEqual(255);
          expect(plainTiesOf([x, y, rel({ name, supertype: 'Personal', subtype: w })])).toMatchObject([{ a: ID(1), b: ID(2), word: w }]);
        }
      }
    });

    it('one of the two renamed, or both: still a line, the word still theirs', () => {
      for (const name of ['Jo, son of Marit Oske', 'Joren Oske, son of The Net Mender', 'Jo, son of Mar']) {
        expect(kin(name, 'Parent', ofMarit)).toMatchObject([{ a: ID(1), b: ID(2), word: 'son' }]);
      }
      expect(ties(rel({ name: 'Jo, debtor of Mar', supertype: 'Personal', subtype: 'debtor', ...ofMarit }))).toMatchObject([{ a: ID(2), b: ID(1), word: 'debtor' }]);
    });

    it('two of one name, a name with a comma or two spaces in it', () => {
      const two = (a: string, b: string, r: Record<string, unknown>) => {
        const [x, y] = [mk(1, 'character', { name: a }), mk(2, 'character', { name: b })];
        return plainTiesOf([x, y, rel({ name: tieName(x, y, 'son'), supertype: 'Kinship', subtype: 'Parent', ...ofMarit, ...r })]);
      };
      for (const [a, b] of [['John', 'John'], ['Ebba, of the quay', 'Marit, son of nobody'], ['Ebba  Lind', 'Marit   Oske']]) {
        expect(two(a, b, {})).toMatchObject([{ a: ID(1), b: ID(2), word: 'son' }]);
      }
    });

    it('a word that leads on by itself stands there without "of", and one that needs its "of" keeps it', () => {
      const named = (name: string, subtype: string) => ties(rel({ name, supertype: 'Personal', subtype }));
      expect(tieName(joren, marit, 'in debt to')).toBe('Joren Oske, in debt to Marit Oske');
      expect(named('Joren Oske, in debt to Marit Oske', 'in debt to')).toMatchObject([{ word: 'in debt to' }]);
      expect(named('Marit Oske, IN LOVE WITH Joren Oske', 'in love with')).toMatchObject([{ a: ID(2), word: 'IN LOVE WITH' }]);
      expect(named('Joren Oske, jealous of Marit Oske', 'jealous of')).toMatchObject([{ word: 'jealous of' }]);
    });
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
    expect(said(rel({ name: 'The unnamed character, brother of Marit Oske' }), mk(1, 'character', { name: '' }), marit)).toMatch(/^The unnamed character, brother of Marit Oske$/);
  });
});

describe('which way a line goes', () => {
  const read = (...r: Element[]) => { const t = ties(...r); const to = headOf(t); return { to, words: t.map(x => lineText(x, to)) }; };
  const back = { actor: ID(2), characters: [ID(1)] };

  it('to the other, with "of", unless the word leads on by itself', () => {
    expect(read(rel({ supertype: 'debtor' }))).toEqual({ to: ID(2), words: ['debtor of'] });
    for (const w of ['in debt to', 'Jealous of', 'in love with']) expect(read(rel({ supertype: w }))).toEqual({ to: ID(2), words: [w] });
    // Only a whole word at its end leads on.
    expect(read(rel({ supertype: 'proof' }))).toEqual({ to: ID(2), words: ['proof of'] });
  });

  it('neither way for a word as true of the one as of the other, a marriage, and a word of the two together', () => {
    const wed = { ...rel({}), ...kinRelation('marriage', joren, marit), name: 'Joren Oske, husband of Marit Oske' } as Element;
    for (const [r, word] of [[rel({ supertype: 'Old Friend' }), 'Old Friend'], [wed, 'husband'], [rel({ name: '' }), 'brother']] as const) {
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
