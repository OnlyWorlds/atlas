/**
 * One person alone in a page's text, through the real editor: what is typed is saved, and all the rest of the text
 * stays in the file byte for byte, however the editor writes it (`src/core/page-forms.ts`, DESIGN_SHARING.md #74).
 */
import { afterEach, describe, it, expect } from 'vitest';
import { mountWorkspaceEditor, type WorkspaceEditorHandle } from '../../src/middle/writing-workspace-editor';
import { writtenBy } from '../../src/middle/prose-take';
import { learnWritten, meetPage, openText, withOpen, type OpenText } from '../../src/middle/share-open-text';
import { compilePageStory, type PageBlock } from '../../src/core/sharing';
import { unitsOf } from '../../src/core/page-units';
import type { Element } from '../../src/core/types';

let handle: WorkspaceEditorHandle | null = null;
let at: OpenText;
let now: Element;
afterEach(() => { handle?.destroy(); handle = null; });

function open(text: string): void {
  handle?.destroy();
  document.body.replaceChildren();
  const target = document.createElement('div');
  document.body.appendChild(target);
  handle = mountWorkspaceEditor({ target, initialMarkdown: text, initialJson: null, onUpdate: () => {} } as never);
  now = { id: 'pg', type: 'narrative', subtype: 'page', name: 'P', story: text } as unknown as Element;
  at = openText(now, [{ id: 'p', kind: 'prose', markdown: text } as PageBlock], 'p');
  learnWritten(at, text, handle.getMarkdown(), md => writtenBy(handle!.editor, md));
}
/** A letter after the first `words`. */
function typeAfter(words: string, letter = 'Q'): void {
  let pos = -1;
  handle!.editor.state.doc.descendants((node, p) => { const i = node.isText ? node.text!.indexOf(words) : -1; if (pos < 0 && i >= 0) pos = p + i + words.length; });
  expect(pos, words).toBeGreaterThan(0);
  handle!.editor.view.dispatch(handle!.editor.state.tr.insertText(letter, pos));
}
/** What the file says after a save. */
function saved(): string {
  const met = meetPage(at, now, handle!.getMarkdown(), []);
  const blocks = withOpen(at, met.base, met.text, null);
  now = { ...now, story: compilePageStory(blocks, () => null) } as Element;
  at.bases = [{ story: String((now as unknown as { story: string }).story), blocks }];
  learnWritten(at, met.text, handle!.getMarkdown(), md => writtenBy(handle!.editor, md));
  return met.text;
}

describe('type one letter', () => {
  it('and a list with empty lines between its points keeps every point, and its empty lines', () => {
    for (const [text, words, wanted] of [
      ['Beasts\n\n- wolves\n\n- ravens\n\n- bats', 'Beasts', 'BeastsQ\n\n- wolves\n\n- ravens\n\n- bats'],
      ['Beasts\n\n- wolves\n\n- ravens\n\n- bats', 'ravens', 'Beasts\n\n- wolves\n\n- ravensQ\n\n- bats'],
      ['1. wolves\n\n2. ravens\n\n3. bats\n\nEnd', 'End', '1. wolves\n\n2. ravens\n\n3. bats\n\nEndQ'],
      ['* wolves\n  * grey\n  * white\n\n* ravens\n\n\n\nEnd', 'ravens', '* wolves\n  * grey\n  * white\n\n* ravensQ\n\n\n\nEnd'],
      ['***\n\n---\n\n***\n\nEnd', 'End', '***\n\n---\n\n***\n\nEndQ'],
      ['~~~\na\n\nb\n~~~\n\nEnd', 'End', '~~~\na\n\nb\n~~~\n\nEndQ'],
      ['+ wolves\n+ ravens\nand crows\n\n***\n\nEnd', 'End', '+ wolves\n+ ravens\nand crows\n\n***\n\nEndQ'],
    ]) {
      open(text);
      typeAfter(words);
      expect(saved()).toBe(wanted);
    }
  });
  it('again and again, a new point among them, and one taken away', () => {
    open('* wolves\n\n* ravens\n\n* bats\n\n__End__');
    typeAfter('ravens');
    expect(saved()).toBe('* wolves\n\n* ravensQ\n\n* bats\n\n__End__');
    typeAfter('bats');
    handle!.editor.commands.focus('end');
    expect(saved()).toBe('* wolves\n\n* ravensQ\n\n* batsQ\n\n__End__');
    let pos = 0;
    handle!.editor.state.doc.descendants((node, p) => { if (node.isText && node.text === 'wolves') pos = p + 6; });
    handle!.editor.chain().setTextSelection(pos).splitListItem('listItem').insertContent('owls').run();
    expect(saved()).toBe('* wolves\n\n* owls\n\n* ravensQ\n\n* batsQ\n\n__End__');
    handle!.editor.state.doc.descendants((node, p) => { if (node.type.name === 'listItem' && node.textContent === 'wolves') pos = p; });
    handle!.editor.view.dispatch(handle!.editor.state.tr.delete(pos, pos + 10));
    expect(saved()).toBe('* owls\n\n* ravensQ\n\n* batsQ\n\n__End__');
  });
  it('and what they changed meanwhile is told from how the editor writes what stands there', () => {
    const text = '* wolves\n\n* ravens\n\n__End__';
    open(text);
    typeAfter('ravens');
    const met = meetPage(at, { ...now, story: text.replace('wolves', 'wolves, two').replace('__End__', '__The end__') } as Element, handle!.getMarkdown(), []);
    expect([met.text, met.merged!.both]).toEqual(['* wolves, two\n\n* ravensQ\n\n__The end__', false]);
  });
});

it('with dice: every other paragraph and point is in the file byte for byte, with what lies between them', () => {
  let a = 11;
  const roll = (n: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >>> 8) % n; };
  for (let run = 0; run < 250; run++) {
    let k = 0;
    const w = (): string => `w${run}x${k++}z`;
    const list = (mark: (i: number) => string, gap: string): string => Array.from({ length: 1 + roll(4) }, (_, i) => `${mark(i)} ${w()} ${w()}${roll(4) ? '' : `\n${' '.repeat(mark(i).length + 1)}${mark(0)} ${w()}\n${' '.repeat(mark(i).length + 1)}${mark(1)} ${w()}`}`).join(gap);
    const kinds: (() => string)[] = [
      () => `${w()} ${w()}`, () => `${w()}  \n${w()}`, () => `__${w()}__ and *${w()}* a_b`, () => `## ${w()}`, () => `${w()}\n---`,
      () => list(() => ['-', '*', '+'][run % 3], '\n'), () => list(() => ['-', '*', '+'][run % 3], '\n\n'), () => list(i => `${i + 1}.`, '\n'), () => list(i => `${i + 1}.`, '\n\n'), () => list(() => '1.', '\n'),
      () => `${w()}\n- ${w()}\n- ${w()}`, () => `> ${w()}\n> ${w()}\n>\n> ${w()}`, () => `> ${w()}\n${w()}`, () => ['***', '---', '* * *'][roll(3)],
      () => `| ${w()} | ${w()} |\n|---|:-:|\n| ${w()} | ${w()} |`, () => `<!-- ${w()}\n\n${w()} -->`, () => `[${w()}]: https://a.test/${w()} "${w()}"`, () => `![${w()}](https://a.test/${w()}.png) ${w()}`,
      () => `- [ ] ${w()}\n- [x] ${w()}`, () => `1066. ${w()}\n1215. ${w()}`, () => `> | ${w()} |\n> |---|\n> | ${w()} |`,
      () => `\`\`\`js\n${w()}\n\n- ${w()}\n\`\`\``, () => `~~~\n${w()}\n~~~`, () => `~~~\n${w()}\n\n${w()}\n~~~`, () => `[${w()}](https://a.test/x_y)`, () => `[${w()}](ow://character/0192a000-0000-7000-8000-0000005b0001)`,
    ];
    const blocks: string[] = [];
    let was = -1;
    while (blocks.length < 2 + roll(6)) {
      // Two lists side by side are one to the editor, and a rule under a line underlines it.
      let kind = roll(kinds.length);
      while (kind >= 5 && kind <= 10 && was >= 5 && was <= 10) kind = roll(kinds.length);
      blocks.push(kinds[was = kind]());
    }
    const text = blocks.map((b, i) => (i === 0 ? '' : '\n\n' + '\n'.repeat(roll(3) ? 0 : 2)) + b).join('');
    open(text);
    const spots = (handle!.editor.state.doc.textContent.match(/w\d+x\d+z/g) ?? []).filter(s => text.includes(s));
    if (spots.length === 0) continue;
    const words = spots[roll(spots.length)];
    typeAfter(words);
    const out = saved();
    // Code whose fence the editor writes otherwise goes as one: half of it would never close.
    const code = blocks.find(b => b.startsWith('~~~') && b.includes(words));
    const unit = code ? { from: text.indexOf(code), to: text.indexOf(code) + code.length } : unitsOf(text).find(u => text.slice(u.from, u.to).includes(words))!;
    const wrong = `run ${run}, ${words} in ${JSON.stringify(text)}\n${JSON.stringify(out)}`;
    expect(out.startsWith(text.slice(0, unit.from)), wrong).toBe(true);
    expect(out.endsWith(text.slice(unit.to)), wrong).toBe(true);
    expect(out, wrong).toContain(`${words}Q`);
    for (const s of spots) expect(out.split(s).length, wrong).toBe(2);
  }
});
