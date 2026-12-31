/**
 * What stands beside a block kept as typed stays whole, and what is typed comes back as it was: Backspace and Delete at
 * the edge of a block of code, marks that begin and end within each other, a tag somebody typed, a list two in.
 */
import { afterEach, describe, it, expect } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { mountWorkspaceEditor, type WorkspaceEditorHandle } from '../../src/middle/writing-workspace-editor';
import { readStory } from '../../src/middle/story-reader';
import { pastStoriesOf, serializeDocToMarkdown } from '../../src/middle/writing-workspace-markdown';
import { PICTURE } from '../../src/core/kept-as-typed';
import { storyOutranksSidecar } from '../../src/middle/story-sidecar';
import { inOrder } from '../../src/middle/writing-workspace-load';
import { refusesLink } from '../../src/middle/prose-link-existing';

const KIRA = '[Kira](ow://character/0193a1c2-7d3e-7f00-8a11-00000000c0de)';
let h: WorkspaceEditorHandle | null = null;
afterEach(() => { h?.destroy(); h = null; });
function open(story: string, json: JSONContent | null = null): WorkspaceEditorHandle {
  h?.destroy();
  const target = document.createElement('div');
  document.body.replaceChildren(target);
  return h = mountWorkspaceEditor({ target, initialMarkdown: story, initialJson: json, onUpdate: () => {} } as never);
}
/** The caret, or a selection, by the block's place and the offset in it. */
function select(from: [number, number], to = from): void {
  const at = ([block, offset]: [number, number]): number => {
    let pos = 0;
    for (let i = 0; i < block; i++) pos += h!.editor.state.doc.child(i).nodeSize;
    return pos + 1 + (offset < 0 ? h!.editor.state.doc.child(block).content.size : offset);
  };
  h!.editor.commands.setTextSelection({ from: at(from), to: at(to) });
}
function press(key: string, more: KeyboardEventInit = {}): void {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
  h!.editor.view.someProp('handleKeyDown', f => f(h!.editor.view, event));
}
const twice = (story: string): string[] => { const once = serializeDocToMarkdown(readStory(story)); return [once, serializeDocToMarkdown(readStory(once))]; };

describe('at the edge of a block kept as typed, and of code', () => {
  const after = `${KIRA} went home with **${KIRA}**, see ![mill](https://x.test/m.png).`;
  for (const block of ['<!-- todo -->', '```\ncode\n```']) {
    const story = `${block}\n\n${after}`;
    it(`${block.slice(0, 4)}: no key there takes a link or a picture out of the next paragraph`, () => {
      for (const more of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
        open(story); select([1, 0]); press('Backspace', more);
        expect(h!.getMarkdown(), `Backspace ${JSON.stringify(more)}`).toBe(story);
        open(story); select([0, -1]); press('Delete', more);
        expect(h!.getMarkdown(), `Delete ${JSON.stringify(more)}`).toBe(story);
      }
    });
    it(`${block.slice(0, 4)}: a selection from it into the paragraph takes out what is selected and nothing else`, () => {
      for (const key of ['Backspace', 'Delete']) {
        open(story); select([0, 3], [1, 1]); press(key);
        const left = h!.getMarkdown();
        expect(left).toContain('went home with');
        expect(left).toContain(`**${KIRA}**`);
        expect(left).toContain('![mill](https://x.test/m.png)');
      }
    });
  }
  it('nor inside a list or a quote, nor after one that ends in code', () => {
    for (const [story, words] of [
      [`- one\n  \`\`\`\n  code\n  \`\`\`\n\n  ${after}`, 'code'], [`> \`\`\`\n> code\n> \`\`\`\n>\n> ${after}`, 'code'], [`- one\n  \`\`\`\n  code\n  \`\`\`\n\n${after}`, 'code'],
    ]) {
      for (const key of ['Backspace', 'Delete']) {
        const before = open(story).getMarkdown();
        let [code, next] = [-1, -1];
        h!.editor.state.doc.descendants((node, pos) => { if (node.type.name === 'codeBlock' && node.textContent === words) code = pos; else if (code >= 0 && next < 0 && node.type.name === 'paragraph') next = pos; });
        h!.editor.commands.setTextSelection(key === 'Backspace' ? next + 1 : code + 1 + words.length);
        press(key);
        expect(h!.getMarkdown(), `${key} ${story}`).toBe(before);
      }
    }
    // The first thing in a list still leaves the list.
    open(`\`\`\`\ncode\n\`\`\`\n\n- ${KIRA} left`);
    h!.editor.commands.setTextSelection(9);
    press('Backspace');
    expect(h!.getMarkdown()).toContain(KIRA);
  });
  it('a rule between them is what Backspace takes out', () => {
    open(`\`\`\`\ncode\n\`\`\`\n\n---\n\n${KIRA} left`);
    let at = 0;
    h!.editor.state.doc.descendants((node, pos) => { if (node.type.name === 'paragraph' && !at && node.content.size) at = pos + 1; });
    h!.editor.commands.setTextSelection(at);
    press('Backspace'); press('Backspace');
    expect(h!.getMarkdown()).toContain(`${KIRA} left`);
    expect(h!.getMarkdown()).not.toContain('---');
  });
  it('an empty line after it goes, and plain words join code as they did', () => {
    open('<!-- todo -->\n\nx'); select([1, 0], [1, 1]); press('Backspace'); press('Backspace');
    expect(h!.editor.state.selection.$from.parent.type.name).toBe('codeBlock');
    open('```\ncode\n```\n\nmore'); select([1, 0]); press('Backspace');
    expect(h!.getMarkdown()).toBe('```\ncodemore\n```');
  });
});

it('no link is made over a picture: its address would go', () => {
  open('See the ![mill](https://x.test/m.png) by the river');
  h!.editor.commands.setTextSelection({ from: 5, to: 14 });
  expect(refusesLink(h!.editor)).toBe(true);
  h!.editor.commands.setTextSelection({ from: 1, to: 4 });
  expect(refusesLink(h!.editor)).toBe(false);
});

describe('comes back as it was typed', () => {
  it('a link whose words are its own address, with a _ in it, is no block of its own', () => {
    const story = 'See [https://en.wikipedia.org/wiki/Iron_Age](https://en.wikipedia.org/wiki/Iron_Age) for more.\n\n- [https://x.test/a_b](https://x.test/a_b)\n- two';
    expect(readStory(story).content!.map(n => n.type)).toEqual(['paragraph', 'bulletList', 'paragraph']);
  });
  it('marks within marks, however often it is opened and saved', () => {
    for (const story of ['**a *very* old** mill', '*a **very** old* mill', '**see [the mill](https://x.test/m) now**', '**a `b` c**', '~~a **b** c~~ d', '***both** one*', '***both* one**'])
      expect(twice(story), story).toEqual([story, story]);
  });
  it('with dice: any marks on words side by side', () => {
    let a = 3;
    const roll = (n: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >>> 8) % n; };
    /** Each letter with its marks; white space has none that anybody sees. */
    const shape = (doc: JSONContent): string => doc.content![0].content!.flatMap(n => [...n.text!].map(c => (c.trim() ? `${c}${(n.marks ?? []).map(m => m.type + (m.attrs?.href ?? '')).sort().join()}` : ' '))).join('|');
    let misread = 0;
    const worse: string[] = [];
    for (let run = 0; run < 1500; run++) {
      const content: JSONContent[] = [];
      let was = '';
      for (let k = 0, n = 1 + roll(6); k < n; k++) {
        const marks = [...(roll(4) ? [] : [{ type: 'link', attrs: { href: `https://x.test/${roll(2)}` } }]), ...['bold', 'italic', 'strike'].filter(() => roll(3) === 0).map(type => ({ type })), ...(roll(6) ? [] : [{ type: 'code' }])];
        const key = JSON.stringify(marks);
        if (key === was) continue;
        was = key;
        // The space between two stands with the one of fewer marks, as an editor's bold leaves it.
        if (content.length > 0) {
          const both = (content[content.length - 1].marks ?? []).filter(m => m.type !== 'code' && marks.some(x => JSON.stringify(x) === JSON.stringify(m)));
          content.push({ type: 'text', text: ' ', ...(both.length ? { marks: both } : {}) });
        }
        content.push({ type: 'text', text: `w${k}`, ...(marks.length ? { marks } : {}) });
      }
      // Two pieces of the same marks are one.
      const joined = content.reduce<JSONContent[]>((out, n) => {
        const last = out[out.length - 1];
        if (last && JSON.stringify(last.marks ?? []) === JSON.stringify(n.marks ?? [])) last.text! += n.text; else out.push({ ...n });
        return out;
      }, []);
      const doc = { type: 'doc', content: [{ type: 'paragraph', content: joined }] };
      const markdown = serializeDocToMarkdown(doc);
      // `marked` itself misreads a few ("***a* b *c***", a link struck out in italics): never one the form before read right.
      const right = (text: string): boolean => shape(readStory(text)) === shape(doc);
      if (right(markdown)) { const [once, again] = twice(markdown); expect(again, `run ${run}`).toBe(once); }
      else { misread++; if (right(pastStoriesOf(doc)[0])) worse.push(markdown); }
    }
    expect(worse).toEqual([]);
    expect(misread).toBeLessThan(40);
  });
  it('a tag or an entity somebody typed', () => {
    for (const words of ['Use <br> for a break', 'a <b>bold</b> one', '<!-- no comment', 'x &lt; y &amp;amp; &#39;', '1 < 2 & 3 > 2', 'R&D <3']) {
      const doc: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] };
      const back = readStory(serializeDocToMarkdown(doc));
      expect(back.content, words).toEqual([expect.objectContaining({ type: 'paragraph', content: [{ type: 'text', text: words }] })]);
    }
    expect(serializeDocToMarkdown({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1 < 2 & 3 > 2, R&D <3' }] }] })).toBe('1 < 2 & 3 > 2, R&D <3');
  });
  it('what stands two in under a number stands in its point', () => {
    for (const [story, wanted] of [
      ['1. One\n  - a\n    - b\n  - c\n2. Two', '1. One\n    - a\n        - b\n    - c\n2. Two'],
      ['1. One\n  > said\n2. Two', '1. One\n   > said\n2. Two'],
      ['1. One\n  ```\n  x\n    y\n  ```\n2. Two', '1. One\n   ```\n   x\n     y\n   ```\n2. Two'],
      ['1. One\n  1. a\n  2. b\n2. Two', '1. One\n    1. a\n    2. b\n2. Two'],
      ['10. One\n   - a\n11. Two\n\nEnd', '10. One\n    - a\n11. Two\n\nEnd'],
      ['- x\n  1. One\n    - a\n    - b', '- x\n    1. One\n        - a\n        - b'],
    ]) expect(twice(story), story).toEqual([wanted, wanted]);
  });
  it('with dice: two in is read as three in is, whatever comes after the list, with an empty line or without', () => {
    let a = 21;
    const roll = (n: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >>> 8) % n; };
    for (let run = 0; run < 3000; run++) {
      let k = 0;
      const w = (): string => `w${k++}`;
      const parts: Array<(pad: string) => string> = [];
      for (let n = 1 + roll(3); n > 0; n--) {
        const items = Array.from({ length: 1 + roll(3) }, (_, i) => {
          const under = Array.from({ length: roll(3) }, () => [[`- ${w()}`, `- ${w()}`], [`> ${w()}`], ['```', w(), `  1. ${w()}`, '```'], [`1. ${w()}`, `2. ${w()}`], [w()]][roll(5)]);
          return { head: `${i + 1}. ${w()}`, under, apart: roll(4) === 0 };
        });
        parts.push(pad => items.map(it => [it.head, ...it.under.flatMap(u => [...(it.apart ? [''] : []), ...u.map(l => pad + l)])].join('\n')).join('\n'));
        const after = [`---`, `***`, `# ${w()}`, `> ${w()}`, `- ${w()}`, `1) ${w()}`, '```\nx\n```', `<div>${w()}</div>`, w(), `| ${w()} |\n|---|\n| a |`, '___', `<!-- ${w()} -->`][roll(12)];
        const gap = roll(2) ? '\n' : '\n\n';
        parts.push(() => gap + after + '\n\n');
      }
      const [two, three] = ['  ', '   '].map(pad => parts.map(p => p(pad)).join(''));
      const flat = (doc: JSONContent): string => JSON.stringify(doc.content!.map(n => (n.type === 'codeBlock' && n.attrs?.language ? n.content![0].text!.replace(/^ +/gm, '') : n)));
      expect(flat(readStory(two)), `run ${run}\n${two}`).toBe(flat(readStory(three)));
    }
  });
  it('many lists of points two in are read in a moment, however many', () => {
    const read = (n: number): number => { const story = '## C\n\n1. Kira\n  - goal\n  > said\n2. Tom\n\n'.repeat(n); const t = performance.now(); readStory(story); return performance.now() - t; };
    read(5);
    expect(read(400)).toBeLessThan(1500);
    const ruled = '1. Ka\n  - Go\n---\n'.repeat(400);
    const at = performance.now();
    expect(readStory(ruled).content!.filter(n => n.type === 'horizontalRule').length).toBe(400);
    expect(performance.now() - at).toBeLessThan(1500);
    const deep = Array.from({ length: 12 }, (_, i) => `${'  '.repeat(i)}1. a`).join('\n');
    const t = performance.now();
    readStory(deep);
    expect(performance.now() - t).toBeLessThan(500);
  });
  it('an apostrophe or a space an export wrote as a code stays as it came', () => {
    expect(twice('It&#39;s rain, he&#x27;d said.')).toEqual(['It&#39;s rain, he&#x27;d said.', 'It&#39;s rain, he&#x27;d said.']);
  });
  it('a picture in what is bold stands beside the signs, and the text is read as prose again', () => {
    open('See the ![mill](https://x.test/m.png) now');
    h!.editor.chain().selectAll().toggleBold().run();
    const story = h!.getMarkdown();
    expect(story).toContain('![mill](https://x.test/m.png)');
    expect(readStory(story).content!.map(n => n.type)).toEqual(['paragraph']);
  });
  it('a line with nothing but a &nbsp; is no block of its own', () => {
    expect(readStory('One.\n\n&nbsp;\n\nTwo.').content!.every(n => n.type === 'paragraph')).toBe(true);
  });
});

describe('a picture alone on its line, and a point that begins with a list', () => {
  const MILL = '![mill](https://x.test/m.png)';
  const atWord = (word: string): number => { let at = -1; h!.editor.state.doc.descendants((node, pos) => { if (node.isText && node.text === word) at = pos; }); return at; };
  /** Before 1.164.0 a picture alone was kept loose between the paragraphs, and saved so. */
  const loose: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'before' }] }, { type: 'elementChip', attrs: { id: null, type: PICTURE, label: MILL } }, { type: 'paragraph', content: [{ type: 'text', text: 'after' }] }] };

  it('Enter, Backspace and a letter do what they do anywhere, beside it too', () => {
    const stories: Array<[string, JSONContent | null]> = [[`before\n\n${MILL}\n\nafter`, null], [`${MILL}\n\nafter`, null], [`- ${MILL}\n- after`, null], [`> ${MILL}\n>\n> after`, null], [`1. one\n\n   ${MILL}\n\n   after`, null], [`before\n\n${MILL}\n\nafter`, loose]];
    for (const [story, json] of stories) for (const key of ['Enter', 'Backspace', 'x']) {
      const what = `${key} in ${JSON.stringify(story)}${json ? ', as it was saved' : ''}`;
      open(story, json);
      expect(h!.getMarkdown(), what).toBe(story);
      h!.editor.commands.setTextSelection(atWord('after'));
      if (key === 'x') h!.editor.commands.insertContent('x'); else press(key);
      expect(() => h!.editor.state.doc.check(), what).not.toThrow();
      expect(h!.getMarkdown(), what).not.toBe(story);
      expect(h!.getMarkdown(), what).toContain(MILL);
    }
    // Put into an open text the same way.
    open('x').setContent(loose, '');
    expect(() => h!.editor.state.doc.check()).not.toThrow();
  });
  it('a point that begins with a list takes a new point by Enter', () => {
    for (const [story, wanted] of [['1. 1. a', '1. 1. a\n   2. b'], ['- - a', '- - a\n  - b'], ['1. - a', '1. - a\n   - b'], ['- 1. a', '- 1. a\n  2. b'], ['1. 1. a\n2. c', '1. 1. a\n   2. b\n2. c']]) {
      open(story);
      expect(h!.getMarkdown()).toBe(story);
      h!.editor.commands.setTextSelection(atWord('a') + 1);
      press('Enter');
      h!.editor.commands.insertContent('b');
      expect(h!.getMarkdown(), story).toBe(wanted);
    }
  });
  it('words on the line under the sign are the point\'s, two pictures stay on a line each, empty points make no rule', () => {
    for (const [story, wanted] of [['1. a\n2.\n   Then she went.\n3. c', '1. a\n2. Then she went.\n3. c'], [`-\n  ${KIRA} left`, `- ${KIRA} left`], [`-\n  ${MILL}`, `- ${MILL}`], ['-\n  - a', '- - a'],
      [`${MILL}\n\n${MILL}`, `${MILL}\n\n${MILL}`], [`- ${MILL}\n\n  ${MILL}`, `- ${MILL}\n\n  ${MILL}`], ['- a\n\n  ---', '- a\n\n  ---'], ['- 1. a\n\n     ---', '- 1. a\n\n     ---'], ['- [ ] a\n\n  ---', '- [ ] a\n\n  ---']]) expect(twice(story), story).toEqual([wanted, wanted]);
    const picture = loose.content![1];
    open('', { type: 'doc', content: [picture, picture] });
    expect(h!.getMarkdown()).toBe(`${MILL}\n\n${MILL}`);
    const point = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content: [{ type: 'paragraph' }, ...content] });
    const list = (...content: JSONContent[]): JSONContent => ({ type: 'bulletList', content });
    const kira: JSONContent = { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Kira lives' }] }] };
    for (const deep of [list(point(list(point(list(point(), kira))))), list(point(list(point(list(point()))))), list(point(list(point(list(point(list(point(), kira))))))), list(kira, point(list(point(list(point(), kira)))))]) {
      const story = serializeDocToMarkdown({ type: 'doc', content: [deep] });
      expect(readStory(story).content![0], story).toEqual(deep);
    }
  });
  it('under words no point is lost for having none: a rule alone in it, or nothing', () => {
    for (const story of ['10. w\n\n    1. ---', '- 1. a\n\n  b\n\n  1. ---', '- w\n\n  1.\n  2. b', '- w\n\n  -\n  - b', '1. ---\n2. b', '- w\n  1. b', '- a\n  - > x\n  - b']) {
      const read = readStory(story);
      expect(readStory(serializeDocToMarkdown(read)), story).toEqual(read);
    }
    const ruled = readStory('10. w\n\n    1. ---');
    expect(serializeDocToMarkdown(ruled)).toBe('10. w\n    1. ---');
    // As 1.164.0 wrote it: still its own save.
    expect(storyOutranksSidecar(ruled, '10. w\n    1.\n       ---')).toBe(false);
  });
  it('a damaged rich text is no reason to throw', () => {
    for (const bad of [{ type: 'doc', content: [null, { type: 'paragraph' }] }, { type: 'doc', content: [{ type: 'paragraph', content: 'abc' }] }, { type: 'doc', content: [{ type: 'listItem', content: [null] }] }]) expect(() => inOrder(bad as unknown as JSONContent), JSON.stringify(bad)).not.toThrow();
  });
  it('an empty point under words is no heading of them, and one saved so before is still its own save', () => {
    const point = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
    const words = (text?: string): JSONContent => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });
    const doc: JSONContent = { type: 'doc', content: [{ type: 'bulletList', content: [point(words('a'), { type: 'bulletList', content: [point(words()), point(words('b'))] })] }] };
    const story = serializeDocToMarkdown(doc);
    expect(readStory(story).content![0]).toEqual(doc.content![0]);
    expect(pastStoriesOf(doc)).toContain('- a\n    -\n    - b');
    expect(storyOutranksSidecar(doc, '- a\n    -\n    - b')).toBe(false);
  });
  it('a bullet with a list two in and a second paragraph keeps its bold and its links', () => {
    for (const lead of ['**Kira**', KIRA]) expect(serializeDocToMarkdown(readStory(`- ${lead}\n  1. One\n    - a\n\n  more`))).toBe(`- ${lead}\n    1. One\n        - a\n\n  more`);
  });
  it('with dice: whatever a story holds, it opens as a document the editor allows, and is saved the same the second time', () => {
    let a = 77;
    const roll = (n: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >>> 8) % n; };
    const line = (): string => ['word', MILL, `${MILL} word`, KIRA, '**bold**', `${MILL} ${MILL}`, ''][roll(7)];
    const block = (deep: number): string => {
      const under = (sign: string, text: string): string => text.split('\n').map((l, i) => (i === 0 ? sign : l && ' '.repeat(sign.length)) + l).join('\n');
      const kind = roll(deep > 2 ? 3 : 7);
      if (kind < 3) return line();
      if (kind === 3) return block(deep + 1).split('\n').map(l => `> ${l}`.trimEnd()).join('\n');
      if (kind === 4) return '```\ncode\n```';
      const sign = kind === 5 ? '- ' : '1. ';
      return Array.from({ length: 1 + roll(3) }, () => under(sign, Array.from({ length: 1 + roll(2) }, () => block(deep + 1)).join('\n\n'))).join('\n');
    };
    const { schema } = open('x').editor;
    for (let run = 0; run < 250; run++) {
      const story = Array.from({ length: 1 + roll(3) }, () => block(0)).join('\n\n');
      if (!story.trim()) continue;
      expect(() => schema.nodeFromJSON(readStory(story)).check(), `run ${run}\n${story}`).not.toThrow();
      // Beside an empty point an empty line may come or go.
      const [once, again] = twice(story).map(text => text.replace(/\n[> ]*(?=\n)/g, ''));
      expect(again, `run ${run}\n${story}`).toBe(once);
      expect(once.split(MILL).length, `run ${run}\n${story}`).toBe(story.split(MILL).length);
    }
  }, 20_000);
});

it('marks as an earlier Atlas wrote them are still its own save', () => {
  const doc = readStory('**a *very* old**');
  expect(pastStoriesOf(doc)).toContain('**a *****very***** old**');
});
