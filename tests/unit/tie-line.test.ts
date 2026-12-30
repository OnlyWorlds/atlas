/** Who a Character is to another, its rules (`core/tie-line.ts`): whom the line offers, what a word becomes, what is there already, how it reads. */
import { describe, expect, it } from 'vitest';
import type { Element, WorldRegistryEntry } from '../../src/core/types';
import { tidyWord, WORD_MOST } from '../../src/core/tie-word';
import { pairNames, stillAsWritten, tieBar, tieFollows, tiePeople, tieReads, tieRelation, tiesOfPerson, wordSentence } from '../../src/core/tie-line';
import { familyView } from '../../src/core/family';

const ID = (n: number) => `0698cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, name: string, extra: Record<string, unknown> = {}): Element =>
  ({ id: ID(n), type, name, local_updated_at: `2026-12-29T10:${String(n).padStart(2, '0')}:00Z`, ...extra }) as unknown as Element;
const local = { id: 'w', name: 'W', state: 'local-only' } as WorldRegistryEntry;
const none = (): boolean => false;

const joren = mk(1, 'character', 'Joren Oske');
const marit = mk(2, 'character', 'Marit Oske');
const ares = mk(3, 'character', 'Ares');
const people = [joren, marit, ares];
let next = 20;
const written = (me: Element, other: Element, word: string): Element =>
  ({ ...tieRelation(me, other, word), id: ID(next++), type: 'relation' }) as unknown as Element;
const reads = (all: Element[], me: Element): string[] => tiesOfPerson(all, me.id).map(t => tieReads(t, me.id, new Map(all.map(e => [e.id, e]))));

it('two people are named in as few words as name them both', () => {
  const pair = (a: string, b: string): string => pairNames(mk(40, 'character', a), mk(41, 'character', b));
  expect(pair('Joren Oske', 'Marit Oske')).toBe('Joren and Marit Oske');
  expect(pair('Lord Vane', 'Lady Anna Vane')).toBe('Lord and Lady Anna Vane');
  for (const [a, b] of [['Joren Oske', 'Ebba Lind'], ['Joren Oske II', 'Marit Vane II'], ['Sam Hill Jr.', 'Tom Dale Jr.'], ['The Duke of Vane', 'Anna Vane'], ['Oske', 'Marit Oske'], ['Ares', 'Ares']]) {
    expect(pair(a, b)).toBe(`${a} and ${b}`);
  }
  expect(pair('', '')).toBe('The unnamed character and the unnamed character');
});

describe('whom the line offers', () => {
  it('every other Character, the last touched first', () => {
    expect(tiePeople(joren, people, local, none)).toEqual([ID(3), ID(2)]);
  });
  it('nobody proposed, known of only by name, or kept here; and nothing on another kind of page', () => {
    const all = [...people, mk(4, 'character', 'Doubt', { x_review_proposed: { by: 'm1' } }), mk(5, 'location', 'Quay')];
    expect(tiePeople(joren, all, local, none)).toEqual([ID(3), ID(2)]);
    expect(tiePeople(joren, all, local, id => id === ID(3))).toEqual([ID(2)]);
    expect(tiePeople(all[4], all, local, none)).toEqual([]);
  });
  it('one who is not this person\'s to change is offered: nothing is written on them', () => {
    const contributor = { id: 'w', name: 'W', state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as unknown as WorldRegistryEntry;
    const theirs = { ...marit, created_by: null } as unknown as Element;
    expect(tiePeople(joren, [joren, theirs], contributor, none)).toEqual([ID(2)]);
  });
  it('nobody where nothing may be added, and nobody in a larger world', () => {
    const viewer = { id: 'w', name: 'W', state: 'api-linked', api: { read_only: true } } as unknown as WorldRegistryEntry;
    expect(tiePeople(joren, people, viewer, none)).toEqual([]);
    const many = [...people, ...Array.from({ length: 10 }, (_, i) => mk(10 + i, 'object', `Thing ${i}`))];
    expect(tiePeople(joren, many, local, none)).toEqual([]);
    expect(tiePeople(joren, many.slice(0, 12), local, none)).toHaveLength(2);
  });
});

describe('what a word becomes', () => {
  it('a Relation of the two, the word as typed', () => {
    expect(tieRelation(joren, marit, 'hush money about a Scale')).toEqual({
      name: 'Joren Oske, hush money about a Scale of Marit Oske', supertype: 'Personal', subtype: 'hush money about a Scale', actor: ID(1), characters: [ID(2)],
    });
  });
  it('a word for kin is filed under Kinship, in either case and spelling', () => {
    for (const w of ['brother', 'Half-Sister', 'half brother', 'grandson']) expect(tieRelation(joren, marit, w)).toMatchObject({ supertype: 'Kinship', subtype: w, actor: ID(1) });
    expect(tieRelation(joren, marit, 'brother in arms')).toMatchObject({ supertype: 'Personal', subtype: 'brother in arms' });
    // A word that is the name of something every object has is a word.
    expect(tieRelation(joren, marit, 'constructor')).toMatchObject({ supertype: 'Personal', subtype: 'constructor' });
  });
  it('the family tree\'s own words take its shape: this one the parent, the other the parent, or a marriage', () => {
    const child = [joren, marit, written(joren, marit, 'Father')];
    expect(familyView(child, ID(1)).unions.flatMap(u => u.children.map(c => c.name))).toEqual(['Marit Oske']);
    const parent = [joren, marit, written(joren, marit, 'daughter')];
    expect(familyView(parent, ID(1)).parents.map(p => p.name)).toEqual(['Marit Oske']);
    const wed = [joren, marit, written(joren, marit, 'wife')];
    expect(familyView(wed, ID(1)).unions).toMatchObject([{ married: true, partner: { name: 'Marit Oske' } }]);
    // The typed word stays in the name.
    expect(tieRelation(joren, marit, 'mother')).toEqual({ name: 'Joren Oske, mother of Marit Oske', supertype: 'Kinship', subtype: 'Parent', actor: ID(1), characters: [ID(2)] });
    expect(tieRelation(joren, marit, 'son')).toEqual({ name: 'Joren Oske, son of Marit Oske', supertype: 'Kinship', subtype: 'Parent', actor: ID(2), characters: [ID(1)] });
    expect(tieRelation(joren, marit, 'husband')).toEqual({ name: 'Joren Oske, husband of Marit Oske', supertype: 'Kinship', subtype: 'Marriage', characters: [ID(1), ID(2)] });
  });
  it('parents with somebody are filed as no parent of theirs', () => {
    expect(tieRelation(joren, marit, 'parents with')).toEqual({ name: 'Joren Oske, parents with Marit Oske', supertype: 'Personal', subtype: 'parents with', actor: ID(1), characters: [ID(2)] });
  });
  it('the look-up finds kin and the tree\'s shapes behind an article, an "of", an end mark, and many for one', () => {
    for (const w of ['the brother', 'her brother', 'brothers']) expect(tieRelation(joren, marit, w)).toMatchObject({ supertype: 'Kinship', subtype: w });
    for (const w of ['my mother', 'Mother', 'the father']) expect(tieRelation(joren, marit, w)).toMatchObject({ subtype: 'Parent', actor: ID(1), name: `Joren Oske, ${w} of Marit Oske` });
    expect(tieRelation(joren, marit, 'his wife')).toMatchObject({ subtype: 'Marriage' });
  });
  it('is tidied: spaces, line breaks, and no longer than the box', () => {
    expect(tidyWord('  old\r\n friend ')).toBe('old friend');
    expect([...tidyWord('🗝'.repeat(200))]).toHaveLength(WORD_MOST);
    expect(tidyWord(' \n ')).toBe('');
  });
});

describe('what the world says already', () => {
  const bar = (all: Element[], me: Element, other: Element, word: string) => tieBar(all, me, other, word);
  it('the same word of the same two, in either case; another word, or another person, is free', () => {
    const all = [...people, written(joren, marit, 'Brother')];
    expect(bar(all, joren, marit, 'brother')).toEqual({ there: true, words: 'Joren Oske is Marit Oske\'s brother already.' });
    expect(bar(all, joren, marit, 'debtor')).toBeNull();
    expect(bar(all, joren, ares, 'brother')).toBeNull();
  });
  it('a word that is looked up as one that is there: with an article, for many, with an "of"', () => {
    const all = [...people, written(joren, marit, 'the brother'), written(joren, ares, 'best friend')];
    for (const w of ['brother', 'Brother,', 'her brother']) expect(bar(all, joren, marit, w)).toMatchObject({ there: true });
    expect(bar(all, ares, joren, 'best friends with')).toMatchObject({ there: true });
    expect(bar(all, joren, marit, 'half brother')).toBeNull();
  });
  it('a Relation with a name of its own says something else', () => {
    const own = { id: ID(62), type: 'relation', name: 'Joren works off his debt', supertype: 'Economic', subtype: 'Debt', actor: ID(1), characters: [ID(2)] } as unknown as Element;
    expect(bar([...people, own], joren, marit, 'debt')).toBeNull();
  });
  it('from the other side only where a word is as true of the one as of the other', () => {
    expect(bar([...people, written(marit, joren, 'debtor')], joren, marit, 'debtor')).toBeNull();
    expect(bar([...people, written(marit, joren, 'old friend')], joren, marit, 'Old friend')).toMatchObject({ there: true });
  });
  it('of whom the name says it, whoever the actor is', () => {
    const named = { id: ID(61), type: 'relation', name: 'Joren Oske, heir of Marit Oske', subtype: 'Heir', actor: ID(2), characters: [ID(1)] } as unknown as Element;
    expect(bar([...people, named], joren, marit, 'heir')).toMatchObject({ there: true });
    expect(bar([...people, named], marit, joren, 'heir')).toBeNull();
  });
  it('a hidden one says it too, one of three does not', () => {
    const hidden = { ...written(joren, marit, 'rival'), hidden: true } as unknown as Element;
    expect(bar([...people, hidden], joren, marit, 'rival')).toMatchObject({ there: true });
    const three = { ...written(joren, marit, 'rival'), characters: [ID(2), ID(3)] } as unknown as Element;
    expect(bar([...people, three], joren, marit, 'rival')).toBeNull();
  });
  it('kin by the family tree: held, a third parent, a ring', () => {
    const wed = [...people, written(joren, marit, 'husband')];
    expect(bar(wed, marit, joren, 'wife')).toEqual({ there: true, words: 'Joren Oske is married to Marit Oske already.' });
    const son = [...people, written(joren, marit, 'son')];
    expect(bar(son, marit, joren, 'mother')).toEqual({ there: true, words: 'Joren Oske is Marit Oske\'s child already.' });
    expect(bar(son, joren, marit, 'father')).toMatchObject({ there: false });
    const both = [...son, mk(4, 'character', 'Ebba'), written(joren, ares, 'son')];
    expect(bar(both, joren, both[4], 'son')).toEqual({ there: false, words: 'Joren Oske has two parents already.' });
  });
});

describe('how a tie reads on the page of either', () => {
  it('from the one it is said of, and from the other', () => {
    const all = [...people, written(joren, marit, 'debtor'), written(marit, joren, 'Sister'), written(joren, ares, 'rival')];
    expect(reads(all, joren)).toEqual(['is Marit Oske\'s debtor', 'Marit Oske is Joren Oske\'s sister', 'is Ares\' rival']);
    expect(reads(all, marit)).toEqual(['Joren Oske is Marit Oske\'s debtor', 'is Joren Oske\'s sister']);
  });
  it('the family tree\'s shapes in the word typed, somebody renamed since or not', () => {
    const all = [...people, written(joren, marit, 'husband'), written(joren, ares, 'son')];
    expect(reads(all, joren)).toEqual(['is Marit Oske\'s husband', 'is Ares\' son']);
    expect(reads(all, ares)).toEqual(['Joren Oske is Ares\' son']);
    const jo = { ...joren, name: 'Jo' } as unknown as Element;
    expect(reads([jo, ...all.slice(1)], jo)).toEqual(['is Marit Oske\'s husband', 'is Ares\' son']);
  });
  it('a word that leads on by itself goes before the other\'s name', () => {
    const all = [...people, written(joren, marit, 'in debt to')];
    expect(reads(all, joren)).toEqual(['is in debt to Marit Oske']);
    expect(reads(all, marit)).toEqual(['Joren Oske is in debt to Marit Oske']);
    expect(wordSentence(joren, marit, 'in debt to')).toBe('Joren Oske is in debt to Marit Oske');
    expect(tieBar(all, joren, marit, 'In debt to')).toEqual({ there: true, words: 'Joren Oske is In debt to Marit Oske already.' });
  });
  it('a word of the two together, and a marriage and a parent the family tree wrote', () => {
    const bare = (name: string, extra: Record<string, unknown>) => ({ id: ID(60), type: 'relation', name, actor: ID(1), characters: [ID(2)], ...extra }) as unknown as Element;
    const rivalry = [...people, bare('Rivalry', { supertype: 'Political', subtype: 'Rivalry' })];
    expect(reads(rivalry, joren)).toEqual(['Rivalry with Marit Oske']);
    expect(reads(rivalry, marit)).toEqual(['Rivalry with Joren Oske']);
    expect(reads([...people, bare('', { subtype: 'in debt to' })], joren)).toEqual(['In debt to: Joren Oske and Marit Oske']);
    expect(reads([...people, bare('Marriage of Joren Oske and Marit Oske', { supertype: 'Kinship', subtype: 'Marriage' })], joren)).toEqual(['is married to Marit Oske']);
    expect(reads([...people, bare('', { supertype: 'Kinship', subtype: 'Parent' })], marit)).toEqual(['Joren Oske is Marit Oske\'s parent']);
  });
  it('a sentence goes after the name, whatever it ends in; a short one that leads on goes before it', () => {
    const [long, short] = ['the one person on the quay she has never heard of', 'never heard of'];
    const all = [...people, written(joren, marit, long), written(joren, ares, short)];
    expect(all.slice(-2).map(r => r.name)).toEqual([`Joren Oske to Marit Oske: ${long}`, 'Joren Oske, never heard of Ares']);
    expect(reads(all, joren)).toEqual(['is Marit Oske\'s one person on the quay she has never heard of', 'is never heard of Ares']);
  });
  it('the article goes after a name, and nowhere else', () => {
    const all = [...people, written(joren, marit, 'the brother'), written(joren, ares, 'the one who knows about')];
    expect(reads(all, joren)).toEqual(['is Marit Oske\'s brother', 'is the one who knows about Ares']);
  });
});

describe('put right on its own page', () => {
  const tie = (word: string) => written(joren, marit, word);
  /** What the page would write for this change, and how the Relation reads then on the first one's page. */
  const after = (rel: Element, patch: { name?: unknown; subtype?: unknown }, all: Element[] = people) => {
    const follows = tieFollows(rel, patch, [...all, rel]);
    const now = { ...rel, ...patch, ...follows } as Element;
    return { follows, reads: reads([...all, now], joren) };
  };

  it('a new word goes into the name with it', () => {
    expect(after(tie('deckhand'), { subtype: 'first mate' })).toEqual({ follows: { name: 'Joren Oske, first mate of Marit Oske' }, reads: ['is Marit Oske\'s first mate'] });
    expect(after(tie('deckhand'), { subtype: 'in  debt to' })).toEqual({ follows: { name: 'Joren Oske, in debt to Marit Oske' }, reads: ['is in debt to Marit Oske'] });
    expect(after(tie('deckhand'), { subtype: 'steered, the night he drowned' }).follows).toEqual({ name: 'Joren Oske to Marit Oske: steered, the night he drowned' });
    // On the family tree's own shape too, said of the one it was said of.
    expect(after(tie('son'), { subtype: 'ward' }).reads).toEqual(['is Marit Oske\'s ward']);
    const bare = { ...tie('rival'), name: 'Rivalry', subtype: 'Rivalry' } as Element;
    expect(after(bare, { subtype: 'Feud' })).toEqual({ follows: { name: 'Feud' }, reads: ['Feud with Marit Oske'] });
    expect(after({ ...bare, name: '' } as Element, { subtype: 'Feud' })).toEqual({ follows: {}, reads: ['Feud with Marit Oske'] });
  });

  it('a new title that names the two is read for its word, and for whom it is said of', () => {
    expect(after(tie('deckhand'), { name: 'Joren Oske, first mate of Marit Oske' })).toEqual({ follows: { subtype: 'first mate' }, reads: ['is Marit Oske\'s first mate'] });
    expect(after(tie('deckhand'), { name: 'joren oske,  jealous of Marit Oske' })).toEqual({ follows: { subtype: 'jealous of' }, reads: ['is jealous of Marit Oske'] });
    expect(after(tie('deckhand'), { name: 'Joren Oske, in debt to Marit Oske' }).follows).toEqual({ subtype: 'in debt to' });
    expect(after(tie('deckhand'), { name: 'Joren Oske to Marit Oske: steered, the night he drowned' }).reads).toEqual(['is Marit Oske\'s steered, the night he drowned']);
    expect(after(tie('deckhand'), { name: 'Marit Oske, captain of Joren Oske' })).toEqual({ follows: { subtype: 'captain', actor: ID(2), characters: [ID(1)] }, reads: ['Marit Oske is Joren Oske\'s captain'] });
  });

  it('a family word in it moves the family tree along', () => {
    for (const [from, name, actor, child] of [['deckhand', 'Joren Oske, son of Marit Oske', ID(2), ID(1)], ['son', 'Joren Oske, mother of Marit Oske', ID(1), ID(2)]]) {
      expect(after(tie(from), { name }).follows).toEqual({ supertype: 'Kinship', subtype: 'Parent', actor, characters: [child] });
    }
    expect(after(tie('son'), { name: 'Joren Oske, husband of Marit Oske' }).follows).toEqual({ supertype: 'Kinship', subtype: 'Marriage', actor: null, characters: [ID(1), ID(2)] });
    expect(after(tie('son'), { name: 'Joren Oske, ward of Marit Oske' })).toEqual({ follows: { subtype: 'ward', actor: ID(1), characters: [ID(2)] }, reads: ['is Marit Oske\'s ward'] });
  });

  it('any other title is a name of its own, and an empty word none: nothing follows', () => {
    for (const patch of [{ name: 'How Joren came aboard' }, { name: 'Jo, first mate of Marit Oske' }, { name: 'Joren Oske, of Marit Oske' }, { name: 'Joren Oske to Marit Oske: mate' }, { name: `Joren Oske to Marit Oske: ${'x'.repeat(129)}` }, { subtype: '' }, { subtype: null }]) {
      expect(after(tie('deckhand'), patch), JSON.stringify(patch)).toEqual({ follows: {}, reads: [] });
    }
    // Nor for a Relation that is no tie, or for anybody else.
    expect(tieFollows({ ...tie('deckhand'), name: 'The voyage' } as Element, { subtype: 'mate' }, people)).toEqual({});
    expect(tieFollows(joren, { name: 'Jo' }, people)).toEqual({});
  });
});

describe('still as it was written', () => {
  const made = written(joren, marit, 'debtor');
  it('with a sync\'s stamps and empty fields, and not with anything added or changed', () => {
    expect(stillAsWritten(made, { ...made, server_updated_at: 'x', description: '', events: [], created_by: null } as unknown as Element)).toBe(true);
    for (const more of [{ description: 'Forty marks.' }, { subtype: 'rival' }, { characters: [ID(2), ID(3)] }, { name: 'The debt' }, { x_sum: '40' }]) {
      expect(stillAsWritten(made, { ...made, ...more } as unknown as Element)).toBe(false);
    }
  });
});
