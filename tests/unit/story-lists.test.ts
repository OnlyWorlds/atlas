/**
 * What stands under a point of a list stands there again when the story is opened: the document Atlas writes, read by its
 * own reader, has the same points under the same ones (`src/middle/story-reader.ts`).
 */
import { describe, it, expect } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { readStory } from '../../src/middle/story-reader';
import { storyOutranksSidecar } from '../../src/middle/story-sidecar';
import { pastStoriesOf, serializeDocToMarkdown } from '../../src/middle/writing-workspace-markdown';

/** A list as lines: how deep, what kind, what it says. */
function shapeOf(node: JSONContent, depth = 0): string[] {
  return (node.content ?? []).flatMap((child): string[] => {
    if (child.type === 'paragraph') return [`${depth}${node.type === 'listItem' ? '' : ' alone'} ${(child.content ?? []).map(t => (t.marks ?? []).map(m => m.type).join() + (t.text ?? '')).join('')}`];
    if (child.type === 'listItem') return shapeOf(child, depth);
    if (child.type === 'codeBlock') return [`${depth} code ${child.content?.[0]?.text ?? ''}`];
    return [`${depth} ${child.type} ${child.attrs?.start ?? 1}`, ...shapeOf(child, depth + 1)];
  });
}
const read = (markdown: string): string[] => shapeOf(readStory(markdown)).filter(line => line !== '0 alone ');

describe('two points under one stay side by side', () => {
  for (const [name, markdown] of Object.entries({
    'under a number, four in, as Atlas writes them': '1. home\n    - a\n    - b\n    - c\n2. away',
    'under a number, three in': '1. home\n   - a\n   - b\n   - c\n2. away',
    'under a number of two figures': '10. home\n    - a\n    - b\n    - c\n11. away',
    'under a bullet': '- home\n    - a\n    - b\n    - c\n- away',
    'numbers under a number': '1. home\n    1. a\n    2. b\n    3. c\n2. away',
    'numbers under a bullet': '- home\n    1. a\n    2. b\n    3. c\n- away',
  })) it(name, () => {
    const bullet = markdown.startsWith('-');
    const under = /^ +1\. a/m.test(markdown) ? 'orderedList' : 'bulletList';
    const start = Number(/^\d+/.exec(markdown)?.[0] ?? 1);
    expect(read(markdown)).toEqual([`0 ${bullet ? 'bulletList' : 'orderedList'} ${start}`, '1 home', `1 ${under} 1`, '2 a', '2 b', '2 c', '1 away']);
  });
});

it('with dice: any list Atlas writes is read as it was, three deep, whatever its points hold, and written again the same', () => {
  let a = 5;
  const roll = (n: number): number => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >>> 8) % n; };
  for (let run = 0; run < 400; run++) {
    let k = 0;
    const said = (): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text: `w${k++}` }, ...(roll(3) ? [] : [{ type: 'text', text: ' ' }, { type: 'text', marks: [{ type: ['bold', 'italic', 'strike', 'code'][roll(4)] }], text: `m${k++}` }])] });
    /** What stands under a point beside its words; no two lists or quotes in a row, which are one in Markdown. */
    const held = (depth: number): JSONContent[] => {
      const out: JSONContent[] = [];
      for (let n = [0, 0, 1, 1, 2, 3][roll(6)]; n > 0; n--) {
        const kind = roll(depth < 3 ? 5 : 3);
        if (kind === 0) out.push(said());
        else if (kind === 1) out.push({ type: 'codeBlock', content: [{ type: 'text', text: `c${k++}\n\n  - c${k++}` }] });
        else if (out[out.length - 1]?.type !== (kind === 2 ? 'blockquote' : 'bulletList') && !(kind > 2 && /List$/.test(out[out.length - 1]?.type ?? ''))) out.push(kind === 2 ? { type: 'blockquote', content: [said()] } : list(depth + 1));
      }
      return out;
    };
    const list = (depth: number): JSONContent => {
      const ordered = roll(2) === 0;
      const start = ordered && roll(4) === 0 ? 8 + roll(4) : 1;
      return {
        type: ordered ? 'orderedList' : 'bulletList', ...(start > 1 ? { attrs: { start } } : {}),
        content: Array.from({ length: 1 + roll(4) }, () => ({ type: 'listItem', content: [said(), ...held(depth)] })),
      };
    };
    const doc: JSONContent = { type: 'doc', content: [said(), list(1), said()] };
    const markdown = serializeDocToMarkdown(doc);
    expect(read(markdown), `run ${run}\n${markdown}`).toEqual(shapeOf(doc));
    expect(serializeDocToMarkdown(readStory(markdown)), `run ${run}`).toBe(markdown);
  }
});

it('a list two deep is written as it always was, and three deep as an earlier Atlas wrote it is still its own save', () => {
  const point = (text: string, ...under: JSONContent[]): JSONContent => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }, ...under] });
  const list = (...content: JSONContent[]): JSONContent => ({ type: 'bulletList', content });
  const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
  const two = doc(list(point('a', list(point('b'), point('c'))), point('d')));
  expect(serializeDocToMarkdown(two)).toBe('- a\n    - b\n    - c\n- d');
  const three = doc(list(point('a', list(point('b', list(point('c'), point('d')))))));
  const before = '- a\n    - b\n          - c\n          - d';
  expect(serializeDocToMarkdown(three)).toBe('- a\n    - b\n        - c\n        - d');
  expect(pastStoriesOf(three)).toContain(before);
  expect(storyOutranksSidecar(three, before)).toBe(false);
  // A number of four figures and more takes what is under it along.
  const long = doc({ type: 'orderedList', attrs: { start: 1066 }, content: [point('a', list(point('b'), point('c'))), point('d')] });
  expect(read(serializeDocToMarkdown(long))).toEqual(shapeOf(long));
});
