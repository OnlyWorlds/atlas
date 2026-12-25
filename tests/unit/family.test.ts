/**
 * The family tree's reading (`src/core/family.ts`) and its lines
 * (`src/tabs/right/family-lines.ts`): who stands where, in which words, and
 * what a world that contradicts itself, or says too little, is read as.
 */
import { describe, it, expect } from 'vitest';
import { familyTree } from '@onlyworlds/sdk';
import { familyView, kinBarWords, kinLeftOut, kinRelation, kinToAdd, shortName, type FamilyView } from '../../src/core/family';
import { familyLines, standSideBySide, type Box } from '../../src/tabs/right/family-lines';
import type { Element } from '../../src/core/types';
import { greatHouse, house, idOf, marriage, parent, person, type Row } from '../fixtures/family-house';

const view = (rows: Row[], word: string, date?: (n: number) => string): FamilyView =>
  familyView(rows as unknown as Element[], idOf(word), date);
const names = (cards: { name: string }[]): string[] => cards.map(c => c.name);

describe('one person and everyone one step away', () => {
  const v = view(house(), 'osmund');

  it('parents above, with who has parents of their own', () => {
    expect(names(v.parents)).toEqual(['Aldric Ferrow', 'Edda Marl']);
    expect(v.parents.map(p => p.up)).toEqual([true, false]);
    expect(v.parents[0].life).toBe('1150 – 1201');
    expect(v.parents[0].say).toBe('Aldric Ferrow, 1150 – 1201, parents, parent of Osmund Ferrow');
  });

  it('a full sister, and a half-brother named by the parent they share', () => {
    expect(names(v.full)).toEqual(['Ysolde Ferrow']);
    expect(v.rest.map(r => [r.label, names(r.cards)])).toEqual([["Aldric's, with Maud", ['Corwin Tarn']]]);
    expect(v.rest[0].cards[0].say).toBe('Corwin Tarn, born 1172, half brother or sister, Aldric\'s, with Maud');
  });

  it('each marriage with its years and its own children; the unnamed other parent last', () => {
    expect(v.unions.map(u => [u.partner.name, u.tie, names(u.children)])).toEqual([
      ['Elin Harrow', 'married 1203 to 1214', ['Rowan Ferrow', 'Tess Ferrow']],
      ['Brida Voss', 'married 1216', ['Piers Ferrow']],
      ['Other parent not named', '', ['Wat of the Mill']],
    ]);
    expect(v.unions[2].partner.known).toBe(false);
    expect(v.unions[0].children[0].say).toBe('Rowan Ferrow, born 1204, 2 children, child with Elin Harrow');
  });

  it('what a screen reader hears of the move', () => {
    expect(v.said).toBe('The family of Osmund Ferrow: 2 parents, 2 brothers and sisters, 2 partners, 4 children.');
  });

  it('where the world says too little to tell, a sibling is told by the parents written, never "half"', () => {
    const wat = view(house(), 'wat');
    expect(wat.parents.map(p => [p.name, p.known])).toEqual([['Not named', false], ['Osmund Ferrow', true]]);
    expect(wat.full).toEqual([]);
    expect(wat.rest.map(r => [r.label, r.half, names(r.cards)])).toEqual([
      ["Osmund's, with Elin", false, ['Rowan Ferrow', 'Tess Ferrow']], ["Osmund's, with Brida", false, ['Piers Ferrow']]]);
    expect(JSON.stringify(wat)).not.toMatch(/half (brother|sister)/i);
  });

  it('a family typed one parent at a time: nobody is a half brother while a parent is still to come', () => {
    const people = [person('j', 'Josiah Tarn'), person('l', 'Ellen Tarn'), person('w', 'Walter Tarn'), person('e', 'Edwin Tarn'), person('y', 'Lily Tarn')];
    const rest = (rows: Row[]) => view([...people, ...rows], 'w').rest.map(r => [r.label, r.half, names(r.cards)]);
    expect(rest([parent('j', ['w', 'e'])])).toEqual([["Josiah's child, no other parent yet", false, ['Edwin Tarn']]]);
    expect(rest([parent('j', ['w', 'e', 'y'])])).toEqual([["Josiah's children, no other parent yet", false, ['Edwin Tarn', 'Lily Tarn']]]);
    expect(rest([parent('j', ['w', 'e']), parent('l', ['e'])])).toEqual([["Josiah's, with Ellen", false, ['Edwin Tarn']]]);
    expect(rest([parent('j', ['w', 'e']), parent('l', ['w', 'e'])])).toEqual([]);
    expect(rest([parent('j', ['w', 'e']), parent(null, ['e'])])).toEqual([["Josiah's child, the other parent not named", false, ['Edwin Tarn']]]);
    expect(view([...people, person('n', ''), parent('n', ['w', 'e'])], 'w').rest[0].label).toBe("The unnamed character's child, no other parent yet");
    expect(rest([parent('zz', ['w', 'e']), parent('l', ['e'])])).toEqual([['The same parent, not shown here, with Ellen', false, ['Edwin Tarn']]]);
    expect(view([...people, parent('j', ['w', 'e'])], 'w').rest[0].cards[0].say).toBe("Edwin Tarn, brother or sister, Josiah's child, no other parent yet");
  });

  it('one parent written: one place, and no dashed second', () => {
    expect(names(view(house(), 'rowan').parents)).toHaveLength(2);
    const v1 = view([person('a', 'Ada'), person('b', 'Bo'), parent('a', ['b'])], 'b');
    expect(names(v1.parents)).toEqual(['Ada']);
  });

  it('a child with no marriage says none is recorded; a marriage with no dates says married', () => {
    expect(view(house(), 'maud').unions[0].tie).toBe('no marriage recorded');
    expect(view([person('a', 'Ada'), person('b', 'Bo'), marriage('a', 'b')], 'a').unions[0].tie).toBe('married');
    expect(view([person('a', 'Ada'), person('b', 'Bo'), marriage('a', 'b', undefined, 1200)], 'a').unions[0].tie).toBe('married until 1200');
    expect(view([person('a', 'Ada'), person('b', 'Bo'), marriage('a', 'b', 1190, 1200), marriage('a', 'b', 1210)], 'a').unions[0].tie)
      .toBe('married 1190 to 1200, then 1210');
  });

  it('dates speak as the world\'s calendar does, and a date that is no number is left out', () => {
    expect(view(house(), 'osmund', y => `year ${y}`).unions[1].tie).toBe('married year 1216');
    const odd = view([person('a', 'Ada', undefined, undefined, { birth_date: 'that winter', death_date: { y: 1 } }), person('b', 'Bo'), parent('a', ['b'])], 'b');
    expect(odd.parents[0].life).toBe('');
  });
});

describe('short names', () => {
  const s = (name: string) => shortName({ type: 'character', name } as unknown as Element);
  it('the first word, unless it is a title', () => {
    expect(s('Aldric Ferrow')).toBe('Aldric');
    expect(s('The Mad King')).toBe('The Mad King');
    expect(s('Lady Edda')).toBe('Lady Edda');
    expect(s('St. Osyth')).toBe('St. Osyth');
    expect(s('  ')).toBe('the unnamed character');
  });
  it('two parents who share a first word are named whole', () => {
    const rows = [person('a', 'Aegon the Elder'), person('b', 'Aegon the Younger'), person('c', 'Cal'), person('d', 'Dee'), person('e', 'Eve'),
      parent('a', ['c', 'd']), parent('b', ['c']), parent('e', ['d'])];
    expect(view(rows, 'c').rest[0].label).toBe("Aegon the Elder's, with Eve");
  });
});

describe('a world that cannot be true, or is broken', () => {
  it('someone who is their own grandparent: said in words, both marked', () => {
    const v = view([...house(), parent('rowan', ['osmund'])], 'osmund');
    expect(v.loop).toBe("Osmund is named as a parent of Rowan, and Rowan is named as a parent of Osmund. That can't all be true.");
    expect(v.me.odd).toBe(true);
    expect(v.parents.find(p => p.name === 'Rowan Ferrow')?.odd).toBe(true);
    expect(v.parents.find(p => p.name === 'Aldric Ferrow')?.odd).toBe(false);
  });

  it('a ring of three is said from the top down, and one of fifty names only a few', () => {
    const three = view([person('a', 'Ada'), person('b', 'Bo'), person('c', 'Cy'), parent('b', ['a']), parent('c', ['b']), parent('a', ['c'])], 'a');
    expect(three.loop).toBe("Ada is named as a parent of Cy, Cy is named as a parent of Bo, and Bo is named as a parent of Ada. That can't all be true.");
    const ring = Array.from({ length: 50 }, (_, i) => `p${i}`);
    const rows = [...ring.map((w, i) => person(w, `N${i}`)), ...ring.map((w, i) => parent(ring[(i + 1) % 50], [w]))];
    expect(view(rows, 'p0').loop).toBe("Going up from parent to parent, N0 comes back to N0, through N1, N2, N3 and 46 more. That can't all be true.");
  });

  it('someone who is not here keeps their place and cannot be pressed', () => {
    const v = view([person('b', 'Bo'), parent('gone', ['b']), marriage('b', 'lost', 1200)], 'b');
    expect(v.parents.map(p => [p.name, p.known])).toEqual([['Someone not shown here', false]]);
    expect(v.unions[0].partner.known).toBe(false);
  });

  it('a hidden or proposed tie is shown and marked, the person\'s own mark too', () => {
    const rows = [person('a', 'Ada'), person('b', 'Bo'), person('c', 'Cy', undefined, undefined, { hidden: true }), person('d', 'Dee'),
      parent('a', ['b'], { hidden: true }), parent('c', ['b']), parent('a', ['d'], { x_review_proposed: { at: '2026-12-01' } }), marriage('a', 'c', 1200, undefined, { hidden: true })];
    const v = view(rows, 'b');
    expect(v.parents.map(p => [p.name, p.marks])).toEqual(expect.arrayContaining([['Ada', ['Hidden']], ['Cy', ['Hidden']]]));
    expect(v.rest[0].cards[0].marks).toEqual(['Proposed']);
    expect(v.parents.find(p => p.name === 'Ada')!.say).toBe('Ada, Hidden, parent of Bo');
    expect(view(rows, 'a').unions.find(u => u.partner.name === 'Cy')!.tieMarks).toEqual(['Hidden']);
  });

  it('a tie also said by a plain Relation carries no mark', () => {
    const v = view([person('a', 'Ada'), person('b', 'Bo'), parent('a', ['b'], { hidden: true }), parent('a', ['b'])], 'b');
    expect(v.parents[0].marks).toEqual([]);
  });

  it('no name, odd shapes and foreign rows never throw', () => {
    const rows = [person('a', undefined as unknown as string), person('b', 'Bo', undefined, undefined, { name: 42 }),
      { id: idOf('x1'), type: 'relation', supertype: 'Kinship', subtype: 'Parent', actor: idOf('a'), characters: 'nobody' },
      { id: idOf('x2'), type: 'relation', supertype: 'Kinship', subtype: 'Marriage', characters: [idOf('a')] },
      { id: idOf('x3'), type: 'relation', supertype: 7, subtype: null, characters: [null, 3, {}] },
      parent('a', ['b', 'a'])] as Row[];
    const v = view(rows, 'b');
    expect(v.parents[0].name).toBe('The unnamed character');
    expect(view(rows, 'a').unions[0].children).toHaveLength(1);
  });

  it('two hundred children by one parent are read at once', () => {
    const kids = Array.from({ length: 200 }, (_, i) => `k${i}`);
    const rows = [person('a', 'Ada'), ...kids.map((k, i) => person(k, `Kid ${i}`)), parent('a', kids)];
    const t = performance.now();
    expect(view(rows, 'a').unions[0].children).toHaveLength(200);
    expect(view(rows, 'k7').rest[0].cards).toHaveLength(199);
    expect(performance.now() - t).toBeLessThan(2000);
  });

  it('a Blood tie is no parent, and no Relation at all is nobody', () => {
    const rows = [person('a', 'Ada'), person('b', 'Bo'), { ...parent('a', ['b']), subtype: 'Blood' }];
    expect(view(rows, 'b').empty).toBe(true);
    expect(view(house(), 'osmund').empty).toBe(false);
  });
});

describe('the Relation a tie is written as', () => {
  const [a, b] = [person('a', 'Ada'), person('b', 'Bo')] as unknown as Element[];
  it('a parent is the actor, the child among the characters; a marriage has no actor', () => {
    expect(kinRelation('parent', a, b)).toEqual({ name: 'Bo, parent of Ada', supertype: 'Kinship', subtype: 'Parent', actor: b.id, characters: [a.id] });
    expect(kinRelation('child', a, b)).toEqual({ name: 'Ada, parent of Bo', supertype: 'Kinship', subtype: 'Parent', actor: a.id, characters: [b.id] });
    expect(kinRelation('marriage', a, b)).toEqual({ name: 'Marriage of Ada and Bo', supertype: 'Kinship', subtype: 'Marriage', characters: [a.id, b.id] });
  });
  it('and the reader reads each back as what was asked for', () => {
    const read = (kind: 'parent' | 'marriage' | 'child') =>
      familyTree([a, b, { id: idOf('r'), type: 'relation', ...kinRelation(kind, a, b) }]).of(a.id);
    expect(read('parent').parents[0].id).toBe(b.id);
    expect(read('child').unions[0].children[0].id).toBe(b.id);
    expect(read('marriage').unions[0]).toMatchObject({ partner: b.id, children: [] });
  });
});

describe('what can be added, and who is offered', () => {
  const words = (rows: Row[], word: string, kind: 'parent' | 'marriage' | 'child') => {
    const out = kinLeftOut(rows as unknown as Element[], idOf(word), kind);
    return rows.filter(r => r.type === 'character' && !out.has(r.id)).map(r => r.name!.split(' ')[0]);
  };
  it('a parent only while fewer than two are written, an unnamed one counted', () => {
    expect(kinToAdd(view(house(), 'osmund'))).toEqual(['marriage', 'child']);
    expect(kinToAdd(view(house(), 'wat'))).toEqual(['marriage', 'child']);
    expect(kinToAdd(view(house(), 'elin'))).toEqual(['parent', 'marriage', 'child']);
    expect(kinToAdd(view([person('a', 'Ada'), person('b', 'Bo'), parent('a', ['b'])], 'b'))).toEqual(['parent', 'marriage', 'child']);
  });
  it('says why of each', () => {
    const rows = [person('a', 'Ada'), person('b', 'Bo'), person('c', 'Cy'), person('d', 'Dee'), person('e', 'Eve'), person('f', 'Fay'), parent('a', ['b']), parent('b', ['c']), parent('d', ['f']), parent('e', ['f']), marriage('b', 'd')];
    const why = (word: string, kind: 'parent' | 'marriage' | 'child') => kinBarWords(kinLeftOut(rows as unknown as Element[], idOf('b'), kind).get(idOf(word)), kind, 'Bo');
    expect(why('b', 'child')).toBe('is the one this family is drawn for, so cannot be picked.');
    expect(why('c', 'child')).toBe("is Bo's child already.");
    expect(why('f', 'child')).toBe('has two parents already.');
    expect(why('a', 'child')).toBe('is among the ancestors of Bo, so cannot be a child here.');
    expect(why('a', 'parent')).toBe("is Bo's parent already.");
    expect(why('c', 'parent')).toBe('descends from Bo, so cannot be a parent here.');
    expect(why('d', 'marriage')).toBe('is married to Bo already.');
  });
  it('never whoever holds the tie, nor anyone it would make their own ancestor', () => {
    const rows = [person('a', 'Ada'), person('b', 'Bo'), person('c', 'Cy'), person('d', 'Dee'), parent('a', ['b']), parent('b', ['c']), marriage('b', 'd')];
    expect(words(rows, 'b', 'parent')).toEqual(['Dee']);
    expect(words(rows, 'b', 'child')).toEqual(['Dee']);
    expect(words(rows, 'b', 'marriage')).toEqual(['Ada', 'Cy']);
    expect(words(rows, 'a', 'parent')).toEqual(['Dee']);
    expect(words(rows, 'd', 'child')).toEqual(['Ada', 'Bo', 'Cy']);
  });
  it('a child with two parents is no one\'s third; a ring already there ends the walk', () => {
    expect(words(house(), 'brida', 'child')).not.toContain('Rowan');
    expect(words(house(), 'brida', 'child')).toContain('Joan');
    const ring = [person('a', 'Ada'), person('b', 'Bo'), person('c', 'Cy'), parent('a', ['b']), parent('b', ['a'])];
    expect(words(ring, 'a', 'parent')).toEqual(['Cy']);
  });
});

describe('where the lines run', () => {
  const box = (l: number, t: number, w = 100, h = 40): Box => ({ l, t, r: l + w, b: t + h });
  const base = { me: box(150, 200), parents: [], full: [], rest: [], unions: [], side: false };

  it('each parent comes down to one bar, and the bar to the person', () => {
    const l = familyLines({ ...base, parents: [box(50, 0), { ...box(250, 0, 100, 60), odd: true }] });
    expect(l).toEqual([{ d: 'M100 40V72H200', kind: '' }, { d: 'M300 60V72H200', kind: 'odd' }, { d: 'M200 72V200', kind: '' }]);
  });

  it('only a half sibling\'s line is dashed', () => {
    const l = familyLines({ ...base, parents: [box(50, 0)], full: [box(60, 100)], rest: [{ ...box(220, 100), half: true }, { ...box(220, 150), half: false }] });
    expect(l.slice(2)).toEqual([{ d: 'M160 120H200', kind: '' }, { d: 'M220 120H200', kind: 'half' }, { d: 'M220 170H200', kind: '' }]);
  });

  it('marriages under each other hang from the left edge, side by side from above; children from their own', () => {
    const unions = [{ partner: box(26, 280), children: [box(56, 330), { ...box(56, 380), odd: true }] }];
    expect(familyLines({ ...base, unions })).toEqual([
      { d: 'M200 240V253H9V300H26', kind: '' }, { d: 'M39 320V350H56', kind: '' }, { d: 'M39 320V400H56', kind: 'odd' }]);
    // The column moved right in a wide pane: its line goes with it.
    expect(familyLines({ ...base, unions: [{ partner: box(190, 280), children: [] }] })[0].d).toBe('M200 240V253H173V300H190');
    expect(familyLines({ ...base, unions, side: true })[0].d).toBe('M200 240V253H76V280');
  });

  it('side by side from 600 px, while each marriage keeps a column to read in', () => {
    expect(standSideBySide(599, 3)).toBe(false);
    expect(standSideBySide(600, 3)).toBe(true);
    expect(standSideBySide(900, 1)).toBe(false);
    expect(standSideBySide(780, 5)).toBe(false);
    expect(standSideBySide(1000, 5)).toBe(true);
  });

  it('the great house reads whole: five marriages, twelve children', () => {
    const v = view(greatHouse(), 'harald');
    expect(v.unions).toHaveLength(5);
    expect(v.unions.flatMap(u => u.children)).toHaveLength(12);
    expect(v.full).toHaveLength(3);
    expect(v.rest[0].cards).toHaveLength(2);
    // The made-up dates can be true: each child is born in the marriage, and both live through it.
    const years = (s: string): number[] => (s.match(/\d+/g) ?? []).map(Number);
    for (const u of v.unions) {
      const [from, to] = years(u.tie), [born, died] = years(u.partner.life);
      expect(born + 15 < from && to <= died && to <= years(v.me.life)[1]).toBe(true);
      for (const c of u.children) expect(years(c.life)[0] > from && years(c.life)[0] <= to).toBe(true);
    }
  });
});
