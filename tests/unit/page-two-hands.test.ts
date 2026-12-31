/**
 * One text of a page, through the real editor, by one hand or by two (DESIGN_SHARING.md #74): what a list's numbers and
 * signs say, code and comments with empty lines in them, what stands under a point, and undo.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { OpenPage } from '../fixtures/open-page';
import { asItStood, wordingOf } from '../../src/core/page-forms';
import { mergeOpen } from '../../src/core/page-merge';
import { caretPlace, putCaret } from '../../src/middle/prose-caret';

let page: OpenPage | null = null;
afterEach(() => { page?.close(); page = null; });
const open = (text: string): OpenPage => { page?.close(); return (page = new OpenPage(text)); };
/** Typed alone, what the file says. */
const alone = (text: string, act: (p: OpenPage) => unknown): string => { const p = open(text); act(p); p.save(); return p.story; };
/** They write `their` while I do `act`: what the file says, and whether both texts are said to be there. */
const both = (text: string, their: string, act: (p: OpenPage) => unknown): [string, boolean] => { const p = open(text); act(p); const said = p.theyWrite(their).save(); return [p.story, said]; };

const YEARS = '1066. Hastings\n1215. Magna\n1348. Plague';
const PLAIN = '1. Hastings\n2. Magna\n3. Plague';

describe('a number that says something itself', () => {
  it('is saved as it is typed', () => {
    expect(alone(`Then:\n\n${YEARS}\n\nEnd`, p => p.replace('1215', '1216'))).toBe(`Then:\n\n${YEARS.replace('1215', '1216')}\n\nEnd`);
    expect(alone(YEARS, p => p.replace('1066', '1067'))).toBe(YEARS.replace('1066', '1067'));
    expect(alone(YEARS, p => p.replace('1215', '1').replace('1066', '2'))).toBe('2. Hastings\n1. Magna\n1348. Plague');
    expect(alone(YEARS, p => p.replace('1066', '1').replace('1215', '2').replace('1348', '3'))).toBe(PLAIN);
    expect(alone(YEARS, p => p.replace('1215.', '1215)'))).toBe(YEARS.replace('1215.', '1215)'));
  });
  it('stays as somebody else corrected it, and the point stands twice where both did', () => {
    const [was, now] = [YEARS, YEARS.replace('1215', '1216')].map(list => `${list}\n\nEnd`);
    expect(both(was, now, p => p.typeAfter('End', ' mine'))).toEqual([`${now} mine`, false]);
    expect(both(was, now, p => p.typeAfter('Plague', ' mine'))).toEqual([now.replace('Plague', 'Plague mine'), false]);
    expect(both(was, now, p => p.typeAfter('Magna', ' mine'))).toEqual([now.replace('Magna', 'Magna mine'), false]);
    expect(both(was, now, p => p.replace('1215', '1217'))).toEqual([now.replace('1216. Magna', '1216. Magna\n1217. Magna'), true]);
  });
  it('and years they make of a list I add a point to stand, my point with the number it was given', () => {
    const more = '1066. Hastings\n2. Stamford\n1215. Magna\n1348. Plague';
    expect(both(PLAIN, YEARS, p => p.caretAfter('Hastings').enter().type('Stamford'))).toEqual([more, false]);
    const p = open(PLAIN);
    p.theyWrite(YEARS).save();
    p.typeAfter('Magna', ' Carta').save();
    expect(p.story).toBe(YEARS.replace('Magna', 'Magna Carta'));
  });
  it('and two of one year are no list that runs on', () => {
    expect(both('958. a\n958. b\n\nEnd', '958. a\n959. b\n\nEnd', p => p.typeAfter('End', ' mine'))).toEqual(['958. a\n959. b\n\nEnd mine', false]);
    expect(both('1. a\n1. b\n\nEnd', '1. a\n2. b\n\nEnd', p => p.typeAfter('End', ' mine'))).toEqual(['1. a\n1. b\n\nEnd mine', false]);
  });
  it('and a list they make years of, or plain, or begin at another number, is as they made it', () => {
    for (const [was, now] of [[PLAIN, YEARS], [YEARS, PLAIN], [PLAIN, '5. Hastings\n6. Magna\n7. Plague'], ['1215. Magna', '1216. Magna']]) {
      expect(both(`${was}\n\nEnd`, `${now}\n\nEnd`, p => p.typeAfter('End', ' mine'))).toEqual([`${now}\n\nEnd mine`, false]);
      expect(both(`${was}\n\nEnd`, `${now}\n\nEnd`, p => p.typeAfter('Magna', ' mine'))).toEqual([`${now.replace('Magna', 'Magna mine')}\n\nEnd`, false]);
    }
  });
});

describe('the sign of a list\'s numbers', () => {
  const LIST = '1) wolves\n2) ravens\n3) bats';
  it('is the one the file has, for a point typed in and for a new one', () => {
    for (const beast of ['wolves', 'ravens', 'bats']) expect(alone(LIST, p => p.typeAfter(beast, 'Q'))).toBe(LIST.replace(beast, `${beast}Q`));
    expect(alone(LIST, p => p.caretAfter('wolves').enter().type('owls'))).toBe('1) wolves\n2) owls\n3) ravens\n4) bats');
    expect(alone(LIST, p => p.caretAfter('bats').enter().type('owls'))).toBe(`${LIST}\n4) owls`);
    expect(alone(`${YEARS}\n\n1) wolves`, p => p.typeAfter('wolves', 'Q'))).toBe(`${YEARS}\n\n1) wolvesQ`);
    expect(alone('1. a\n2. b\n\n1) wolves\n2) ravens', p => p.typeAfter('ravens', 'Q'))).toBe('1. a\n2. b\n\n1) wolves\n2) ravensQ');
  });
  it('with somebody else\'s points in it too', () => {
    expect(both(LIST, `1) owls\n${LIST.replace(/\d/g, d => String(+d + 1))}`, p => p.typeAfter('ravens', 'Q'))).toEqual(['1) owls\n2) wolves\n3) ravensQ\n4) bats', false]);
    expect(both(LIST, '1. wolves\n2. owls\n3. ravens\n4. bats', p => p.typeAfter('ravens', 'Q'))).toEqual(['1) wolves\n2) owls\n3) ravensQ\n4) bats', false]);
  });
});

describe('code and a comment with an empty line in them are one, whatever stands in them', () => {
  const CODE = '```\na\n\nb\n```';
  const text = (block: string): string => `Before\n\n${block}\n\nAfter.\n\n## Then`;
  it('in a text', () => {
    expect(both(text(CODE), text(CODE.replace('b', 'b theirs')), p => p.typeAfter('a\n\nb', ' mine'))).toEqual([text(`${CODE.replace('b', 'b theirs')}\n\n${CODE.replace('b', 'b mine')}`), true]);
    expect(both(text(CODE), 'Before\n\nAfter.\n\n## Then', p => p.typeAfter('a\n\nb', ' mine'))).toEqual([text(CODE.replace('b', 'b mine')), false]);
    for (const tag of ['pre', 'script']) {
      const raw = `<${tag}>\na\n\nb\n</${tag}>`;
      const [, said] = both(text(raw), text(raw.replace('b\n', 'b theirs\n')), p => p.typeAfter('a\n\nb', ' mine'));
      expect([tag, said]).toEqual([tag, true]);
      const stays = page!.story;
      expect(stays.split(tag === 'pre' ? /<\/pre>|\n```(?=\n)/ : '</script>').length, stays).toBeGreaterThanOrEqual(3);
      expect(both(text(raw), 'Before\n\nAfter.\n\n## Then', p => p.typeAfter('a', ' mine'))[0]).toMatch(/^Before\n\n(?:<script>|```)\na mine\n\nb\n+(?:<\/script>|```)\n\nAfter/);
    }
    const comment = '<!-- a\n\n- b\n\nc -->';
    expect(both(text(comment), 'Before\n\nAfter.\n\n## Then', p => p.typeAfter('<!-- a', ' mine'))).toEqual([text(comment.replace('a', 'a mine')), false]);
    expect(both(text(comment), text(comment.replace('c', 'c theirs')), p => p.typeAfter('<!-- a', ' mine'))).toEqual([text(`${comment.replace('c', 'c theirs')}\n\n${comment.replace('a', 'a mine')}`), true]);
  });
  it('and under a point, with an empty line before it or none, where the point\'s words are another\'s', () => {
    const under = (block: string): string => `- wolves\n\n${block.replace(/^(?=.)/gm, '  ')}\n- ravens`;
    for (const block of [CODE, '> said he', '<!-- a\n\nb -->']) {
      const theirs = block.replace(/a|he/, '$& theirs');
      // The editor writes no empty line between a point's words and what stands under them; a list with a comment it leaves as typed.
      const tight = ([out, said]: [string, boolean]): [string, boolean] => [out.replace(/\n\n(?= +(?:```|>|<!--))/, '\n'), said];
      expect(tight(both(under(block), under(theirs), p => p.typeAfter('wolves', ' mine')))).toEqual(tight([under(theirs).replace('wolves', 'wolves mine'), false]));
      const deep = (b: string): string => `- beasts\n${under(b).replace(/^(?=.)/gm, '    ')}\n- end`;
      expect(tight(both(deep(block), deep(theirs), p => p.typeAfter('ravens', ' mine')))).toEqual(tight([deep(theirs).replace('ravens', 'ravens mine'), false]));
    }
  });
});

it('a paragraph right under a list, what its last point holds two in: a save with nothing typed changes nothing', () => {
  const held = ['', '\n  1. b', '\n  1. b\n     ```\n     c\n     ```', '\n  1. b\n    ```\n    c\n    ```', '\n  - b\n    ~~~\n    c\n    ~~~', '\n  ```\n  c\n  ```', '\n  > q', '\n  * b\n  > q'];
  for (const [first, last] of [['- x', '- a'], ['* x', '* a'], ['1. x', '2. a']]) for (const under of held) {
    const list = `${first}\n${last}${last === '- a' ? under : under.replace(/\n {2}/g, `\n${' '.repeat(last.length - 1)}`)}`;
    const text = `${list}\nText`;
    const p = open(text);
    p.save();
    expect(p.story).toBe(text);
    p.typeAfter('x', 'Q').save();
    expect(p.story).toBe(text.replace('x', 'xQ'));
    // Put together so, by somebody who took out what stood between.
    const q = open(`${list}\n\nGone.\n\nText`);
    q.typeAfter('x', 'Q').theyWrite(text).save();
    const once = q.story;
    q.save();
    expect(q.story, once).toBe(once);
    q.editor.state.doc.check();
  }
});

it('a point that begins with a heading, a quote, code or a list, and one with nothing in it, stay as they stand', () => {
  for (const text of ['* # wolves\n* > ravens\n* \n* oats', '* ```\n  a\n\n  b\n  ```\n* - c\n* oats', '1) # wolves\n2) > ravens\n3) oats']) {
    const p = open(text);
    p.save();
    expect(p.story).toBe(text);
    p.typeAfter('oats', 'Q').save();
    expect(p.story).toBe(`${text}Q`);
  }
});

it('a link whose address stands elsewhere in the text is no change, wherever one types', () => {
  const text = 'See [wolves] and [ravens][r].\n\n* a\n* b\n\nEnd.\n\n[wolves]: https://a.test/w\n[r]: https://a.test/r';
  const p = open(text);
  p.save();
  expect(p.story).toBe(text);
  p.typeAfter('End', 'Q').save();
  expect(p.story).toBe(text.replace('End', 'EndQ'));
});

it('numbers they gave a plain list are shown in the open text, and what is under a point stays however wide its number is', () => {
  const list = '1) wolves\n2) ravens\n   1) grey\n   2) black';
  const p = open(list);
  p.typeAfter('wolves', ' mine').theyWrite(list.replace('1) wolves', '974) wolves').replace('2) ravens', '1066) ravens').replace(/ {3}/g, '      ')).save();
  const once = p.story;
  expect(p.says()).toMatch(/^974\) wolves mine\n1066\) ravens/);
  p.save();
  expect(p.story).toBe(once);
  const ones = Array.from({ length: 11 }, (_, i) => `1. p${i}z\n   - under`).join('\n');
  expect(alone(ones, q => q.typeAfter('p3z', 'Q'))).toBe(ones.replace('p3z\n   -', 'p3zQ\n    -'));
});

it('a new point stands as far in as those of its list, so the next is not under it', () => {
  const list = 'Beasts\n\n   1. wolves\n   2. ravens';
  const more = 'Beasts\n\n   1. wolves\n   2. owls\n   3. ravens';
  expect(alone(list, p => p.caretAfter('wolves').enter().type('owls'))).toBe(more);
  expect(both(list, more, p => p.typeAfter('ravens', ' mine'))).toEqual([`${more} mine`, false]);
  expect(both(list, 'Beasts\n\n1. wolves\n2. owls\n3. ravens', p => p.typeAfter('ravens', ' mine'))).toEqual([`${more} mine`, false]);
});

it('a paragraph of theirs between two points of a list kept as typed is none of the words of the point after it', () => {
  const list = '1. wolves\n2. ravens\n   ~~~\n   a\n   ```\n\n   b\n   ~~~\n3. bats';
  const p = open(list);
  p.typeAfter('bats', ' mine').theyWrite(list.replace('\n3.', '\n\nTheirs.\n\n3.')).save();
  for (const text of [p.story, p.says()]) expect(text).toContain('\n\nTheirs.\n\n3. bats mine');
});

it('words the editor writes otherwise, changed by both, with a new line after mine: there twice, and that is said', () => {
  for (const [was, words] of [['__wolves__ *run*', 'run'], ['Wolves\n---', 'Wolves']]) {
    const [text, said] = both(`One.\n\n${was}\n\nEnd.`, `One.\n\n${was.replace(words, `${words} theirs`)}\n\nEnd.`, p => p.typeAfter(words, ' mine').enter().type('New'));
    expect(text).toContain(`${words} theirs`);
    expect(text).toContain(`${words} mine`);
    expect(said).toBe(true);
  }
  // They took out the empty line before it, so it is part of the one above for them.
  const was = '__One__ *two*\n\n__Three__ *four*';
  expect(both(was, was.replace('\n\n', '\n'), p => p.typeAfter('four', ' mine').enter().type('New'))[1]).toBe(true);
});

describe('where the editor is drawn anew the caret is among the same letters', () => {
  /** The caret after `words`, the page theirs then: what stands before it in its line. */
  const before = (text: string, their: string, words: string): string => {
    const p = open(text);
    p.caretAfter(words).theyWrite(their).save();
    expect(p.redrawn).toBe(1);
    const { $from } = p.editor.state.selection;
    return $from.parent.textBetween(0, $from.parentOffset, '', ' ').split('\n').pop()!;
  };
  const LIST = 'One.\n\n1. Hastings, lost.\n2. Magna\n3. Plague\n\nThe end.';
  const theirs = LIST.replace('1.', '1066.').replace('2.', '1215.').replace('3.', '1348.');
  it('in a list that stands as typed now, at a line\'s end, and beside it', () => {
    expect(before(LIST, theirs, 'Mag')).toBe('1215. Mag');
    expect(before(LIST, theirs, 'lost.')).toBe('1066. Hastings, lost.');
    expect(before(LIST, theirs, 'The e')).toBe('The e');
  });
  it('and where its line stands somewhere else by then', () => {
    const p = open('One.\n\nTwo.\n\nThree.\n\nFour.').caretAfter('Tw');
    const was = caretPlace(p.editor);
    const q = open('One.\n\nThree.\n\nFour.\n\nTwo.');
    putCaret(q.editor, was);
    const { $from } = q.editor.state.selection;
    expect($from.parent.textBetween(0, $from.parentOffset)).toBe('Tw');
  });
  it('at the end of the line before, where its own is gone', () => {
    expect(before(LIST, theirs.replace('\n1215. Magna', ''), 'Mag')).toBe('1066. Hastings, lost.');
  });
});

describe('undo and redo take back only what was typed here', () => {
  const TEXT = 'One line.\n\nThe end.';
  /** They write while I type; then undo, again and again, and redo: their word stands in the editor and in the file. */
  const stands = (text: string, their: string, act: (p: OpenPage) => unknown): void => {
    const p = open(text);
    act(p);
    p.theyWrite(their).save();
    for (const step of ['undo', 'undo', 'undo', 'undo', 'redo', 'redo', 'redo', 'redo', 'redo'] as const) {
      p.editor.commands[step]();
      expect(p.says(), step).toContain('THEIRS');
      p.save();
      expect(p.story, step).toContain('THEIRS');
    }
  };
  it('where theirs came in between what I parted, in a text and in a list', () => {
    stands(TEXT, `${TEXT}\n\nTHEIRS.`, p => p.caretAfter('The end.').enter().type('Mine'));
    stands(TEXT, 'One line.\n\nTHEIRS.\n\nThe end.', p => p.typeAfter('One line.', ' more').enter().type('Mine'));
    stands('- one\n- two\n\nEnd', '- one\n- THEIRS\n- two\n\nEnd', p => p.caretAfter('one').enter().type('mine'));
    stands('- one\n- two', '- one\n    - THEIRS\n- two', p => p.caretAfter('one').enter().type('mine'));
  });
  it('and in a long sitting what one typed last is always taken back, though the history drops its oldest steps', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `w${i}x line here.`);
    const p = open(lines.join('\n\n'));
    for (let i = 0; i < 110; i++) p.typeAfter(`w${(i * 7) % 39}x`, 'Q');
    p.caretAfter('w39x line here.').enter().type('Mine');
    p.theyWrite([...lines, 'THEIRS.'].join('\n\n')).save();
    for (let i = 0; i < 60; i++) {
      p.typeAfter(`w${(i * 7) % 39}x`, 'Z');
      const typed = p.says();
      p.editor.commands.undo();
      expect(p.says(), `step ${i}`).not.toBe(typed);
      p.editor.commands.redo();
      expect(p.says(), `step ${i}`).toBe(typed);
    }
    for (let i = 0; i < 200; i++) p.editor.commands.undo();
    expect(p.says()).toContain('THEIRS.');
  });
  it('and what was typed after that is taken back still', () => {
    const p = open(TEXT);
    p.caretAfter('The end.').enter().type('Mine');
    p.theyWrite(`${TEXT}\n\nTHEIRS.`).save();
    p.typeAfter('One line.', ' later');
    p.editor.commands.undo();
    expect(p.says()).toBe(`${TEXT}\n\nTHEIRS.\n\nMine`);
    p.editor.commands.redo();
    expect(p.says()).toContain('One line. later');
  });
});

it('of any length: ends that are never found, and lists that begin again and again, cost no more than their length', () => {
  const n = 40_000;
  const longer = (up: boolean): string => Array.from({ length: 1000 }, (_, i) => '`'.repeat(up ? 3 + i : 1003 - i)).join('\n');
  for (const text of [
    '```\n'.repeat(n), `${longer(true)}\n${'a\n'.repeat(n)}`, `${longer(false)}x\n${'a\n'.repeat(n)}`, '<!--\n'.repeat(n), `${'<!--\n'.repeat(n)}-->`, '- '.repeat(n), '- a\n\t\tb\n'.repeat(n / 4),
    '1. a\n2. b\n'.repeat(n / 2), Array.from({ length: n / 2 }, (_, i) => `${(i * 7919) % 100_000}. word ${i}`).join('\n'),
  ]) {
    const at = performance.now();
    mergeOpen({ before: [], own: text, after: [] }, `x${text}\n\nTheirs.`, `${text}\n\nMine.`);
    asItStood(wordingOf(text, text, part => part), `${text}\n\nMine.`);
    expect(performance.now() - at, text.slice(0, 20)).toBeLessThan(4000);
  }
});
