/**
 * What somebody else changed in a text while it is open (`src/core/page-merge.ts`, DESIGN_SHARING.md #74): paragraph
 * by paragraph, the text as it was opened, the page of now and what is typed.
 */
import { describe, it, expect } from 'vitest';
import { mergeOpen, type OpenBase } from '../../src/core/page-merge';
import { unitsOf } from '../../src/core/page-units';

const joined = (...paragraphs: string[]): string => paragraphs.join('\n\n');
const alone = (own: string): OpenBase => ({ before: [], own, after: [] });
const [A, B, C, D] = ['The mists never lift.', 'Wolves run on the road.', 'The count is at home.', 'Nobody comes at night.'];
const merge = (theirs: string[], mine: string[], own = [A, B, C, D]) => mergeOpen(alone(joined(...own)), joined(...theirs), joined(...mine));
const said = (theirs: string[], mine: string[], own?: string[]) => { const m = merge(theirs, mine, own); return [m.text.split('\n\n'), m.both]; };
/** The edits, made on mine, give the text: what the open editor is changed by. */
const edited = (mine: string, edits: ReturnType<typeof mergeOpen>['edits']): string[] => {
  const units = unitsOf(mine);
  const out: string[] = [];
  for (let j = 0; j <= units.length; j++) {
    const e = edits.find(x => x.at === j);
    if (e) out.push(...unitsOf(e.put).map(u => u.says));
    if (j < units.length && !e?.drop) out.push(units[j].says);
  }
  return out.map(says => (/^(-|1\.) /.test(says) ? says.replace(/^\S+ /, '').split('\n')[0] : says));
};

describe('a paragraph one of the two changed, added, moved or removed', () => {
  const [A2, B2, C2] = ['The mists never lift, ever.', 'Wolves run on the old road.', 'The count is not at home.'];
  it('stands, whoever it was, with nothing doubled and nobody told', () => {
    expect(said([A2, B, C, D], [A, B, C2, D])).toEqual([[A2, B, C2, D], false]);
    expect(said([A, B, 'New.', C, D], [A, B2, C, D])).toEqual([[A, B2, 'New.', C, D], false]);
    expect(said([A, C, D], [A, B, C, D, 'Mine.'])).toEqual([[A, C, D, 'Mine.'], false]);
    expect(said([D, A, B, C], [A, B, C2, D])).toEqual([[D, A, B, C2], false]);
    expect(said([A, C, B, D], [A2, B, C, D])).toEqual([[A2, C, B, D], false]);
    expect(said([A, B2, C, D], [A, C, B, D])).toEqual([[A, C, B2, D], false]);
    expect(said([A, B, C, D], [A, D])).toEqual([[A, D], false]);
  });
  it('one I moved and they moved stays where I have it; one I changed and they moved stays once, as I have it', () => {
    expect(said([A, D, B, C, 'End.'], [D, A, B, C, 'End.'], [A, B, C, D, 'End.'])).toEqual([[D, A, B, C, 'End.'], false]);
    expect(said([A, C, B, D], [A, B2, C, D])).toEqual([[A, B2, C, D], false]);
  });
});

describe('both', () => {
  it('changed one differently: theirs first, mine right after it, and that is said', () => {
    expect(said([A, 'Wolves run on the ice.', C, D], [A, 'Wolves sleep on the road.', C, D])).toEqual([[A, 'Wolves run on the ice.', 'Wolves sleep on the road.', C, D], true]);
    expect(said(['One.'], ['Two.'], ['Three.'])).toEqual([['One.', 'Two.'], true]);
  });
  it('added at one place: theirs first, then mine, and nothing is said', () => {
    expect(said([A, 'Theirs.', B, C, D], [A, 'Mine.', B, C, D])).toEqual([[A, 'Theirs.', 'Mine.', B, C, D], false]);
  });
  it('made the same change: once', () => {
    expect(said([A, 'New.', 'Wolves!', D], [A, 'New.', 'Wolves!', D])).toEqual([[A, 'New.', 'Wolves!', D], false]);
    expect(said([A, 'New.', B, C, D], [A, 'New.', 'Mine.', B, C, D])).toEqual([[A, 'New.', 'Mine.', B, C, D], false]);
  });
  it('one removed what the other changed: the changed one stays', () => {
    expect(said([A, C, D], [A, 'Wolves run on the ice.', C, D])).toEqual([[A, 'Wolves run on the ice.', C, D], false]);
    expect(said([A, 'Wolves run on the ice.', C, D], [A, C, D])).toEqual([[A, 'Wolves run on the ice.', C, D], false]);
  });
});

describe('the page round the open text', () => {
  const base: OpenBase = { before: ['# Barovia', A], own: joined(B, C), after: ['[ Strahd · element card ]', D] };
  const page = (...own: string[]): string => joined('# Barovia', A, ...own, '[ Strahd · element card ]', D);
  it('what they changed there is no part of it, and what they put before or after it stands beside it', () => {
    const m = mergeOpen(base, page('Before.', B, C, 'After.').replace('Barovia', 'The Domain').replace(D, 'Somebody comes.'), joined('Mine.', B, C));
    expect(m).toMatchObject({ stood: joined(B, C), text: joined('Mine.', B, C), both: false, edits: [] });
  });
  it('what both added at its end: theirs first, and a card of theirs is a block of its own', () => {
    expect(mergeOpen(base, page(B, C, 'Theirs.'), joined(B, C, 'Mine.'))).toMatchObject({ stood: joined(B, C, 'Theirs.'), text: joined(B, C, 'Theirs.', 'Mine.'), both: false });
    expect(mergeOpen(base, page(B, C, '[ Ireena · element card ]', 'Theirs.'), joined(B, C, 'Mine.'))).toMatchObject({ stood: joined(B, C), text: joined(B, C, 'Mine.') });
  });
  it('what they changed in it is, and a neighbour of the same words is not taken for it', () => {
    const m = mergeOpen({ ...base, before: [...base.before, C] }, page(C, B, 'New.', 'The count is out.'), joined('Wolves!', C));
    expect(m).toMatchObject({ stood: joined(B, 'New.', 'The count is out.'), text: joined('Wolves!', 'New.', 'The count is out.'), both: false });
  });
  it('gone whole, what I did not touch goes and what I wrote stays', () => {
    expect(mergeOpen(base, page(), joined(B, 'The count is at home, asleep.', 'New.'))).toMatchObject({ stood: '', text: joined('The count is at home, asleep.', 'New.'), both: false });
    expect(mergeOpen(base, page(), joined(B, C))).toMatchObject({ stood: '', text: '' });
  });
  it('a text begun empty stays mine alone', () => {
    expect(mergeOpen({ ...base, own: '' }, page('Theirs.'), 'Mine.')).toMatchObject({ stood: '', text: 'Mine.', both: false, edits: [] });
  });
});

describe('a list is laid along point by point', () => {
  const both = (own: string, theirs: string, mine: string) => { const m = mergeOpen(alone(own), theirs, mine); return [m.text, m.both]; };
  it('what two people add to one list is in it once, theirs first, with nobody told', () => {
    expect(both('- rope\n- salt', '- rope\n- salt\n- oil', '- rope\n- salt\n- a lamp')).toEqual(['- rope\n- salt\n- oil\n- a lamp', false]);
    expect(both('- rope\n- salt', '- oil\n- rope\n- salt', '- rope\n- bread\n- salt')).toEqual(['- oil\n- rope\n- bread\n- salt', false]);
    expect(both('We need:', 'We need:\n- oil', 'We need:\n\n- a lamp')).toEqual(['We need:\n\n- oil\n- a lamp', false]);
  });
  it('a point is its line with what is indented under it', () => {
    const own = '- rope\n  - ten yards\n  - tarred\n- salt\n\n  Coarse.\n- oil';
    expect(both(own, own.replace('tarred', 'dry'), own.replace('Coarse', 'Fine'))).toEqual([own.replace('tarred', 'dry').replace('Coarse', 'Fine'), false]);
    expect(both('- rope\n- salt', '- rope, tarred\n- salt', '- rope, dry\n- salt\n- oil')).toEqual(['- rope, tarred\n- rope, dry\n- salt\n- oil', true]);
  });
  it('what both write under one point is laid along under it, level by level', () => {
    expect(both('- Supplies\n- Crew', '- Supplies\n  - rope\n- Crew', '- Supplies\n    - oil\n- Crew')).toEqual(['- Supplies\n    - rope\n    - oil\n- Crew', false]);
    expect(both('- Supplies\n  - rope\n  - salt', '- Supplies, dry\n  - rope\n  - salt, coarse\n  - oil', '- Supplies\n  - bread\n  - rope\n  - salt'))
      .toEqual(['- Supplies, dry\n  - bread\n  - rope\n  - salt, coarse\n  - oil', false]);
    const deep = '1. Ship\n   1. Hold\n      - rope\n   2. Deck\n2. Crew';
    expect(both(deep, deep.replace('- rope', '- rope\n      - oil'), deep.replace('- rope', '- rope, old').replace('2. Deck', '2. Mast\n   3. Deck')))
      .toEqual(['1. Ship\n   1. Hold\n      - rope, old\n      - oil\n   2. Mast\n   3. Deck\n2. Crew', false]);
    expect(both('- a\n  - x', '- a\n  - x\n\n  More.', '- a\n  - x\n  - y')).toEqual(['- a\n  - x\n  - y\n\n  More.', false]);
    // The same point under it changed by both: that one twice, and the line.
    expect(both('- Supplies\n  - rope\n  - salt', '- Supplies\n  - rope, new\n  - salt', '- Supplies\n  - rope, old\n  - salt')).toEqual(['- Supplies\n  - rope, new\n  - rope, old\n  - salt', true]);
    // The point itself, too: then it is two points, as with nothing under it.
    expect(both('- Supplies\n  - rope', '- Supplies, dry\n  - rope', '- Supplies, wet\n  - rope')).toEqual(['- Supplies, dry\n  - rope\n- Supplies, wet\n  - rope', true]);
  });
  it('points in a row that both wrote anew: all of theirs, then all of mine, so each reads whole', () => {
    expect(both('1. go\n2. turn\n3. stop', '1. Walk to the gate\n2. Knock twice\n3. stop', '1. Take the boat\n2. Row at night\n3. stop'))
      .toEqual(['1. Walk to the gate\n2. Knock twice\n3. Take the boat\n4. Row at night\n5. stop', true]);
  });
  it('a number changed by a point above is no change, and the numbers of what is put together run on', () => {
    expect(both('1. rope\n2. salt\n3. oil', '1. bread\n2. rope\n3. salt\n4. oil', '1. rope\n2. salt\n3. a lamp\n4. oil')).toEqual(['1. bread\n2. rope\n3. salt\n4. a lamp\n5. oil', false]);
    expect(both('1. rope\n2. salt\n3. oil', '1. salt\n2. oil', '1. rope\n2. salt\n3. oil, much')).toEqual(['1. salt\n2. oil, much', false]);
    expect(both('1. a\n1. b', '1. a\n1. x\n1. b', '1. a\n1. b\n1. y')).toEqual(['1. a\n1. x\n1. b\n1. y', false]);
    const nested = (n: number): string => Array.from({ length: n }, (_, i) => `${i + 1}. p${i}\n${i > 8 ? '    ' : '   '}- q${i}`).join('\n');
    expect(both(nested(9), `1. new\n${nested(9).replace(/^\d/gm, d => String(+d + 1)).replace('10. p8\n   -', '10. p8\n    -')}`, `${nested(9)}\n10. mine`)[0])
      .toBe(`1. new\n${nested(9).replace(/^\d/gm, d => String(+d + 1)).replace('10. p8\n   -', '10. p8\n    -')}\n11. mine`);
  });
  it('numbers that say something themselves are nobody\'s to run on', () => {
    const years = ['1066. battle', '1215. charter', '1346. battle again'].join('\n');
    expect(mergeOpen({ before: [], own: years, after: [] }, years.replace('1215', '1100. a king\n1215'), years.replace('again', 'once more')).text)
      .toBe('1066. battle\n1100. a king\n1215. charter\n1346. battle once more');
  });
  it('a tight list stays tight, a loose one loose, and one mark goes through it', () => {
    expect(both('- a\n\n- b', '- a\n\n- x\n\n- b', '- a\n\n- b\n\n- y')).toEqual(['- a\n\n- x\n\n- b\n\n- y', false]);
    // An editor writes a loose list tight, and every mark as "-": none of it is a change of a point.
    expect(both('* a\n\n* b', '* a\n\n* b, theirs\n\n* x', '- a, mine\n- b\n- y')).toEqual(['- a, mine\n- b, theirs\n- x\n- y', false]);
  });
  it('beside a paragraph with no empty line between, the two are told apart', () => {
    expect(both('We need\n- rope\n- salt', 'We still need\n- rope\n- salt', 'We need\n- rope\n- salt\n- oil')).toEqual(['We still need\n- rope\n- salt\n- oil', false]);
    // No list: a year at a line's start, a rule, an underlined heading, code. Code that isn't closed under its point ends with it.
    // Every line under a table is a row of it, but a rule.
    expect(unitsOf('| a | b |\n|---|---|\n| c | d |\nand e\n---\nf').map(u => u.says)).toEqual(['| a | b |\n|---|---|\n| c | d |\nand e', '---', 'f']);
    expect(['It was in\n1984. Then', 'Head\n---\n\n* * *', '```\n- a\n- b\n\n- c\n```\n\n- d', 'x\n1. a\n2. b\n# H', '- a\n  ```\n- b\n  ```\n- c'].map(text => unitsOf(text).map(u => u.list))).toEqual([[''], ['', ''], ['', '-'], ['', '1.', '1.', ''], ['-', '-', '-']]);
  });
  it('what they put before or after a list is in it, and before a paragraph it is a block of its own', () => {
    const base: OpenBase = { before: ['We need'], own: '- rope\n- salt', after: [D] };
    expect(mergeOpen(base, joined('We need', '- oil\n- rope\n- salt\n- bread', D), '- rope\n- salt')).toMatchObject({ stood: '- oil\n- rope\n- salt\n- bread', text: '- oil\n- rope\n- salt\n- bread' });
    const m = mergeOpen(base, joined('We need\n- rope\n- salt', 'New.', D), '- rope\n- salt\n- oil', 'MARK');
    expect(m.marked).toBe(joined('We need', 'MARK', 'New.', D));
  });
});

it('a line\'s end is no change, and what lies between their paragraphs and mine is kept', () => {
  const own = joined(A, '```\nx\n\n\n\ny\n```', C);
  expect(mergeOpen(alone(own), own.replace(/\n/g, '  \r\n'), joined(own, 'Mine.'))).toMatchObject({ text: joined(own, 'Mine.'), edits: [] });
  expect(mergeOpen(alone(joined(A, C)), own, joined(A, C, 'Mine.')).text).toBe(joined(own, 'Mine.'));
});

/** Seeded dice (mulberry32). */
function dice(seed: number): (n: number) => number {
  let a = seed;
  return n => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

for (const kind of ['paragraph', 'point', 'numbered point', 'point with more under it', 'point under a point']) it(`with dice: each ${kind} as whoever changed it left it, once; both versions of one both changed; nothing else`, () => {
  /** A list of them, numbered as an editor does, or paragraphs apart. */
  const apart = kind === 'paragraph' ? '\n\n' : '\n';
  const within = (text: string): string => (kind === 'point under a point' ? ['- All', ...text.split('\n').filter(Boolean).map(l => `  ${l}`), '- End'].join('\n') : text);
  const together = (units: string[]): string => within(units.map((u, i) => (kind === 'paragraph' ? u : `${kind === 'numbered point' ? `${i + 1}.` : '-'} ${u}${kind.includes('under') ? `\n  - more of ${u}` : ''}`)).join(apart));
  const taken = (text: string): string[] => unitsOf(kind === 'point under a point' ? text.split('\n').slice(1, -1).map(l => l.slice(2)).join('\n') : text).map(u => (kind === 'paragraph' ? u.says : u.says.replace(/^\S+ /, '').split('\n')[0]));
  for (let seed = 1; seed <= 3000; seed++) {
    const roll = dice(seed);
    const own = Array.from({ length: 1 + roll(7) }, (_, i) => `Paragraph number ${i} of the page as it was.`);
    const people = [0, 1].map(who => {
      let text = own.slice();
      const changed = new Map<string, string>();
      const gone = new Set<string>();
      const moved = new Set<string>();
      const added: string[] = [];
      for (let n = roll(4); n > 0; n--) {
        const i = roll(text.length + 1);
        const was = text[i];
        const act = roll(4);
        if (act === 0 || !was) { const p = `Added ${n} by ${who}!`; added.push(p); text.splice(i, 0, p); } else if (!own.includes(was) || moved.has(was)) continue;
        else if (act === 1) { const p = was.replace('page', `page of ${who}`); changed.set(was, p); text[i] = p; } else if (act === 2) { gone.add(was); text = text.filter(p => p !== was); } else { moved.add(was); text.splice(i, 1); text.splice(roll(text.length + 1), 0, was); }
      }
      return { text, changed, gone, moved, added };
    });
    const [they, me] = people;
    const mine = together(me.text);
    const m = mergeOpen(alone(together(own)), together(they.text), mine);
    // What they put before or after the whole text stands beside it, in the page.
    const [head, tail] = m.stood ? together(they.text).split(m.stood) : [together(they.text), ''];
    const all = kind === 'point under a point' ? taken(m.text) : [head, m.text, tail].flatMap(taken);
    if (kind === 'point under a point') expect(m.stood, `seed ${seed}`).toBe(together(they.text));
    if (kind === 'numbered point') expect(unitsOf(m.text).map(u => u.number), `seed ${seed}`).toEqual(unitsOf(m.text).map((_, k) => k + 1));
    if (kind !== 'paragraph') expect(m.text, `seed ${seed}`).not.toContain('\n\n');
    const times = (p: string): number => all.filter(x => x === p).length;
    const at = `seed ${seed}`;
    let conflict = false;
    for (const p of own) {
      const [t, i] = [they.changed.get(p), me.changed.get(p)];
      if (t !== undefined) expect(times(t), at).toBe(1);
      if (i !== undefined) expect(times(i), at).toBe(1);
      // Moved and changed in one go it reads as another paragraph: both are there, each where it was put.
      if (t !== undefined && i !== undefined && they.moved.size + me.moved.size === 0) { conflict = true; if (kind === 'paragraph') expect(all.indexOf(i), at).toBe(all.indexOf(t) + 1); else expect(all.indexOf(i), at).toBeGreaterThan(all.indexOf(t)); }
      expect(times(p), at).toBe(t !== undefined || i !== undefined || they.gone.has(p) || me.gone.has(p) ? 0 : 1);
    }
    for (const p of [...they.added, ...me.added]) expect(times(p), at).toBe(1);
    if (conflict) expect(m.both, at).toBe(true);
    // Another paragraph where one was taken away reads as that one, changed: only then may more be said.
    else if (people.every(p => p.gone.size + p.moved.size === 0)) expect(m.both, at).toBe(false);
    if (kind !== 'point under a point') expect(edited(mine, m.edits), at).toEqual(taken(m.text));
  }
});

it('of any length: 500 paragraphs in under 10 ms, 40,000 without a stall', () => {
  const page = (n: number, word = (i: number) => `Paragraph ${i} of the page, and some words more.`): string[] => Array.from({ length: n }, (_, i) => word(i));
  const timed = (own: string[], theirs: string[], mine: string[]): number => {
    let best = Infinity;
    for (let i = 0; i < 3; i++) { const at = performance.now(); mergeOpen(alone(joined(...own)), joined(...theirs), joined(...mine)); best = Math.min(best, performance.now() - at); }
    return best;
  };
  const small = page(500);
  expect(timed(small, small.map((p, i) => (i % 50 ? p : `${p} Theirs.`)), small.map((p, i) => (i % 70 ? p : `${p} Mine.`)))).toBeLessThan(10);
  const big = page(40_000);
  const alike = page(40_000, () => 'la');
  for (const [own, theirs, mine] of [
    [big, big.map((p, i) => (i % 500 ? p : `${p} Theirs.`)), big.map((p, i) => (i % 700 ? p : `${p} Mine.`))],
    [big, page(40_000, i => `x${i}`), page(40_000, i => `y${i}`)], [big, big.slice().reverse(), ['Mine.', ...big]],
    [alike, ['x', ...alike, 'x'], ['y', ...alike.slice(1), 'y']], [alike, page(40_000, i => (i % 3 ? 'la' : 'lo')), page(40_000, i => (i % 5 ? 'la' : 'le'))],
    [['a'.repeat(1_000_000)], [`${'a'.repeat(500_000)}b${'a'.repeat(500_000)}`], [`${'a'.repeat(1_000_000)}c`]],
  ]) expect(timed(own, theirs, mine)).toBeLessThan(4000);
});
