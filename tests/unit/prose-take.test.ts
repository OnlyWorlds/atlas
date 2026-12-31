/**
 * What somebody else changed, made in the open editor (`src/middle/prose-take.ts`): the caret and what is typed stay
 * where they are, undo takes back only what was typed here, and every kind of block reads as the text says.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { mountWorkspaceEditor, type WorkspaceEditorHandle } from '../../src/middle/writing-workspace-editor';
import { takeEdits } from '../../src/middle/prose-take';
import { readUnits } from '../../src/core/page-units';
import { mergeOpen } from '../../src/core/page-merge';

let handle: WorkspaceEditorHandle | null = null;
let updates = 0;
afterEach(() => { handle?.destroy(); handle = null; });

function open(markdown: string): WorkspaceEditorHandle {
  handle?.destroy();
  updates = 0;
  document.body.replaceChildren();
  const target = document.createElement('div');
  document.body.appendChild(target);
  handle = mountWorkspaceEditor({ target, initialMarkdown: markdown, initialJson: null, onUpdate: () => { updates++; } } as never);
  return handle;
}
/** The caret after the first `words` of the text. */
function caretAfter(words: string): void {
  let at = -1;
  handle!.editor.state.doc.descendants((node, pos) => { const i = node.isText ? node.text!.indexOf(words) : -1; if (at < 0 && i >= 0) at = pos + i + words.length; });
  handle!.editor.commands.setTextSelection(at);
}
const beforeCaret = (): string => { const { $from } = handle!.editor.state.selection; return $from.parent.textBetween(0, $from.parentOffset); };
/** What they made of the page while the editor says what it says. */
function theyWrite(was: string, theirs: string): boolean {
  const mine = handle!.getMarkdown();
  return takeEdits(handle!.editor, mergeOpen({ before: [], own: was, after: [] }, theirs, mine).edits);
}

describe('the open editor takes what they changed', () => {
  const TEXT = 'The mists never lift.\n\nWolves run on the road.\n\nThe count is at home.';
  it('round what is typed: the caret stays, nothing is told as typed, and undo takes back mine alone', () => {
    open(TEXT);
    caretAfter('Wolves run');
    handle!.editor.commands.insertContent(' fast');
    updates = 0;
    expect(theyWrite(TEXT, TEXT.replace('never', 'seldom').replace('\n\nThe count', '\n\nNew.\n\nThe count').replace('home.', 'home, asleep.'))).toBe(true);
    expect(handle!.getMarkdown()).toBe('The mists seldom lift.\n\nWolves run fast on the road.\n\nNew.\n\nThe count is at home, asleep.');
    expect(beforeCaret()).toBe('Wolves run fast');
    expect(updates).toBe(0);
    handle!.editor.commands.undo();
    expect(handle!.getMarkdown()).toBe('The mists seldom lift.\n\nWolves run on the road.\n\nNew.\n\nThe count is at home, asleep.');
  });
  it('in the paragraph the caret rests in, where nothing is typed: it stays among the letters it was among', () => {
    open(TEXT);
    caretAfter('Wolves run on');
    theyWrite(TEXT, TEXT.replace('Wolves', 'Grey wolves').replace('road', 'old road'));
    expect(beforeCaret()).toMatch(/^Grey wolves/);
    open(TEXT);
    caretAfter('Wolves run on');
    theyWrite(TEXT, TEXT.replace('road', 'old road'));
    expect(beforeCaret()).toBe('Wolves run on');
  });
  it('both in one paragraph: theirs before mine, the caret in mine; and in an empty one it stays there', () => {
    open(TEXT);
    caretAfter('The count is');
    handle!.editor.commands.insertContent(' not');
    theyWrite(TEXT, TEXT.replace('home', 'supper'));
    expect(handle!.getMarkdown()).toBe(`${TEXT.replace('home', 'supper')}\n\nThe count is not at home.`);
    expect(beforeCaret()).toBe('The count is not');
    open(TEXT);
    caretAfter('at home.');
    handle!.editor.commands.splitBlock();
    theyWrite(TEXT, `${TEXT}\n\nTheirs.`.replace('Wolves', 'Dogs'));
    expect(beforeCaret()).toBe('');
    handle!.editor.commands.insertContent('Mine.');
    expect(handle!.getMarkdown()).toBe(`${TEXT.replace('Wolves', 'Dogs')}\n\nMine.`);
  });
  it('what comes after the last paragraph stands before an empty one the caret is in', () => {
    open(TEXT);
    caretAfter('at home.');
    handle!.editor.commands.splitBlock();
    expect(takeEdits(handle!.editor, [{ at: 3, put: 'Theirs.', drop: false }])).toBe(true);
    handle!.editor.commands.insertContent('Mine.');
    expect(handle!.getMarkdown()).toBe(`${TEXT}\n\nTheirs.\n\nMine.`);
  });
  it('headings, lists, code, quotes, links and a line in brackets', () => {
    const was = '# One\n\n- a\n- b\n\n1. x\n2. y\n\n```\nq\n\nr\n```\n\n> said\n\nLast.';
    const now = '## One, two\n\n- a\n- c\n\n1. x\n2. z\n\n```\nq\n\ns\n```\n\n> said so\n\n[ Strahd · element card ]\n\nSee [Kira](ow://character/0192a000-0000-7000-8000-0000005b0001).\n\nLast.';
    open(was);
    const start = handle!.getMarkdown();
    caretAfter('Last');
    expect(takeEdits(handle!.editor, mergeOpen({ before: [], own: start, after: [] }, now, start).edits)).toBe(true);
    const merged = handle!.getMarkdown();
    expect(beforeCaret()).toBe('Last');
    expect(merged).toBe(open(now).getMarkdown());
  });
  it('a table they changed is one in the open text, and is written back as it stands', () => {
    const table = '| Beast | Where |\n|---|:-:|\n| wolf | road |';
    const was = `Beasts\n\n${table}\n\nEnd.`;
    open(was);
    caretAfter('End');
    handle!.editor.commands.insertContent('ing');
    expect(theyWrite(was, was.replace('| road |', '| road |\n| bat | mill |'))).toBe(true);
    expect(handle!.getMarkdown()).toBe(`Beasts\n\n${table}\n| bat | mill |\n\nEnding.`);
    expect(beforeCaret()).toBe('Ending');
    // One they put in, and one they took away.
    const now = handle!.getMarkdown();
    expect(theyWrite(now, now.replace('Beasts', 'Beasts\n\n| a |\n|---|\n| b |').replace(/\| Beast [^]*mill \|\n\n/, ''))).toBe(true);
    expect(handle!.getMarkdown()).toBe('Beasts\n\n| a |\n|---|\n| b |\n\nEnding.');
  });
  it('it says the whole text then, or is to be drawn anew: a bare address and a name for a sign are no difference', () => {
    const was = 'See https://a.test/x_y now.\n\nSalt &amp; oil.\n\n1984\\. A year.\n\nEnd.';
    const now = was.replace('End.', 'The end.');
    open(was);
    const { edits, text } = mergeOpen({ before: [], own: was, after: [] }, now, was);
    expect(takeEdits(handle!.editor, edits, `${text} And more.`)).toBe(false);
    expect(handle!.getMarkdown()).toContain('\n\nEnd.');
    expect(takeEdits(handle!.editor, edits, text)).toBe(true);
    expect(handle!.getMarkdown()).toContain('\n\nThe end.');
  });
  it('taken away whole, an empty text is left', () => {
    open(TEXT);
    expect(takeEdits(handle!.editor, [0, 1, 2].map(at => ({ at, put: '', drop: true })))).toBe(true);
    expect(handle!.getMarkdown()).toBe('');
    expect(takeEdits(handle!.editor, [{ at: 0, put: 'One.\n\nTwo.', drop: false }])).toBe(true);
    expect(handle!.getMarkdown()).toBe('One.\n\nTwo.');
  });
});

it('in a list, a point at a time: the caret stays in its own, whatever comes above, below, between or goes', () => {
  const own = 'We need\n\n- rope\n    - ten yards\n- salt\n- oil';
  open(own);
  caretAfter('salt');
  handle!.editor.commands.insertContent(', coarse');
  theyWrite(own, 'We need\n\n- bread\n- rope\n    - ten yards\n    - tarred\n- salt\n- lamp\n\nSoon.');
  expect(handle!.getMarkdown()).toBe('We need\n\n- bread\n- rope\n    - ten yards\n    - tarred\n- salt, coarse\n- lamp');
  expect(beforeCaret()).toBe('salt, coarse');
  caretAfter('ten ya');
  const now = handle!.getMarkdown();
  theyWrite(now, now.replace('ten yards', 'ten yards or more').replace('bread', 'much bread'));
  expect(beforeCaret()).toBe('ten ya');
  const steps = '1. go\n2. turn\n3. stop\n4. rest';
  open(steps);
  caretAfter('sto');
  theyWrite(steps, '1. go\n2. turn\n\nThen wait.\n\n3. stop\n4. rest');
  expect(handle!.getMarkdown()).toBe('1. go\n2. turn\n\nThen wait.\n\n3. stop\n4. rest');
  expect(beforeCaret()).toBe('sto');
  open('- only');
  theyWrite('- only', 'x\n\ny');
  expect(handle!.getMarkdown()).toBe('');
});

it('under one point, with the caret in a point there: it stays, whatever comes above and below it', () => {
  const own = '- Supplies\n    - rope\n    - salt\n- Crew';
  open(own);
  caretAfter('salt');
  handle!.editor.commands.insertContent(', coarse');
  theyWrite(own, '- Supplies, dry\n    - bread\n    - rope\n        - tarred\n    - salt\n    - oil\n- Crew\n- Beasts');
  expect(handle!.getMarkdown()).toBe('- Supplies, dry\n    - bread\n    - rope\n        - tarred\n    - salt, coarse\n    - oil\n- Crew\n- Beasts');
  expect(beforeCaret()).toBe('salt, coarse');
  // One they put before mine and one they changed, in one go.
  open('- a\n- bees');
  caretAfter('be');
  theyWrite('- a\n- bees', '- a\n- x\n- bees, theirs');
  expect(handle!.getMarkdown()).toBe('- a\n- x\n- bees, theirs');
  expect(beforeCaret()).toBe('be');
});

it('with dice: the editor says what the two texts say together, and the caret stays among the letters before it', () => {
  let a = 7;
  const roll = (n: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >>> 8) % n; };
  const words = ['mist', 'wolf', 'road', 'count', 'night', 'home'];
  const line = (): string => Array.from({ length: 4 + roll(5) }, () => words[roll(6)]).join(' ');
  for (let run = 0; run < 150; run++) {
    const block = (): string => [() => `${line()}.`, () => `${line()}.`, () => `${roll(2) ? '#' : '##'} ${line()}`, () => `- ${line()}\n- ${line()}`, () => `- ${line()}\n    - ${line()}\n    - ${line()}\n- ${line()}\n- ${line()}`, () => `1. ${line()}\n2. ${line()}\n3. ${line()}`, () => `| ${line()} | ${line()} |\n|---|---|\n| ${line()} | ${line()} |`, () => `<!-- ${line()} -->`][roll(8)]();
    const own = Array.from({ length: 1 + roll(6) }, block);
    const theirs = own.slice();
    for (let n = 1 + roll(3); n > 0; n--) {
      const i = roll(theirs.length + 1);
      const points = /^(-|1\.) /.test(theirs[i] ?? '') ? theirs[i].split(/\n(?! )/) : [];
      if (points.length > 1 && roll(4) > 0) {
        const k = roll(points.length + 1);
        // Now and then under a point, in the middle or at its end.
        if (k < points.length && roll(3) === 0) { const under = points[k].split('\n'); under.splice(1 + roll(under.length), 0, `    - ${line()}`); points[k] = under.join('\n'); theirs[i] = points.join('\n'); continue; }
        const added = `${points[0].startsWith('1') ? '1.' : '-'} ${line()}`;
        if (k === points.length || roll(3) === 0) points.splice(k, 0, added); else if (roll(3) === 0) points.splice(k, 1); else points[k] += ` ${words[roll(6)]}`;
        theirs[i] = points.map((p, n) => p.replace(/^\d+/, String(n + 1))).join('\n');
      } else if (i === theirs.length || roll(3) === 0) theirs.splice(i, 0, block());
      else if (roll(4) === 0) theirs.splice(i, 1);
      else theirs[i] = `${theirs[i]} ${words[roll(6)]}`;
    }
    const was = open(own.join('\n\n')).getMarkdown();
    const texts: number[] = [];
    handle!.editor.state.doc.descendants((node, pos) => { if (node.isTextblock) texts.push(pos + 1 + roll(node.content.size + 1)); });
    handle!.editor.commands.setTextSelection(texts[roll(texts.length)]);
    handle!.editor.commands.insertContent('MINE');
    const [mine, before] = [handle!.getMarkdown(), beforeCaret()];
    const merged = mergeOpen({ before: [], own: was, after: [] }, theirs.join('\n\n'), mine);
    expect(takeEdits(handle!.editor, merged.edits), `run ${run}`).toBe(true);
    const [said, now] = [handle!.getMarkdown(), beforeCaret()];
    // In a block kept as typed, what they changed above the caret's line stands in the same block.
    expect(now.split('\n').pop(), `run ${run}`).toBe(before.split('\n').pop());
    const [read, wanted] = [readUnits(said), readUnits(merged.text)];
    expect(read.map(u => u.says), `run ${run}`).toEqual(wanted.map(u => u.says));
    // Two lists one right after the other are one to the editor: their numbers are its own.
    if (!wanted.some((u, i) => u.list === '1.' && u.number === 1 && wanted[i - 1]?.list === '1.')) expect(read.map(u => u.number), `run ${run}`).toEqual(wanted.map(u => u.number));
  }
});
