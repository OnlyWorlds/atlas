/**
 * What the editor can't show stays in the story, whatever it is: every kind of Markdown, alone, first, last, between two
 * paragraphs, in a quote and in a list, and random stories of them, are opened in the real editor, a letter is typed at
 * the end and the story is saved, twice over. Every word, number, address and tick of it is still there. And which
 * blocks stand as typed for it: those that would lose something, no other.
 */
import { describe, it, expect } from 'vitest';
import { mountWorkspaceEditor } from '../../src/middle/writing-workspace-editor';
import { readStory } from '../../src/middle/story-reader';
import { normalizeStoryMarkdown } from '../../src/middle/story-sidecar';
import { serializeDocToMarkdown } from '../../src/middle/writing-workspace-markdown';
import { losesSomething } from '../../src/middle/story-loss';
import { AS_TYPED, keptSpans, pictureAlt } from '../../src/core/kept-as-typed';

const ID = '0193a1c2-7d3e-7f00-8a11-00000000c0de';

/** What is typed, and what it says where the words of the source are not that (a tag, an entity, a list's own count). */
const KINDS: Record<string, string | [typed: string, says: string]> = {
  paragraph: 'Rain fell *hard* on **the** ~~old~~ roof, `one two`.',
  'a hard break': 'Rain  \nfell\\\non.',
  heading: '## The mill',
  'an underlined heading': 'The mill\n========',
  bullets: '* oats\n* barley\n    * rye\n\n      and more\n* wheat',
  numbers: '3. oats\n4. barley\n5. rye',
  'numbers that all say one': ['1. oats\n1. barley\n1. rye', 'oats barley rye'],
  'years as a list': '1066. Hastings\n1215. Runnymede\n1346. Crecy',
  'letters as a list': 'a. oats\nb. barley\nc. rye',
  'a list from nought': '0. oats\n1. barley',
  ticks: '- [ ] do **this**\n- [x] done\n  - [X] under [it](https://x.test/it)\n- plain',
  'ticks far apart': '- [ ] do\n\n  more\n\n- [x] done',
  'numbered ticks': '1. [ ] do\n2. [x] done',
  'a tick with a block': '- [ ] > quoted\n- [x] # headed',
  quote: '> He said\n> > and she said\n>\n> - oats',
  rule: 'above\n\n***\n\nbelow',
  'fenced code': '```js title="mill"\nlet a_b = *1*;\n\n  // two\n```',
  'code in tildes that holds a fence': '~~~\n```\ninside\n```\n~~~',
  'indented code': '    let a_b = 1;\n\n    let c = 2;',
  link: 'By [the *mill*](https://x.test/m_1?a=1&b=2).',
  'a link with a title': '[mill](https://x.test/m "At dusk")',
  'a link with a space in its address': '[mill](<https://x.test/a b>)',
  'a link with brackets in its words': '[a \\] mill \\[](https://x.test/m)',
  'a link with nothing in it': 'Here [](https://x.test/none) and [there]().',
  'bare addresses': 'https://x.test/a_b www.x.test <https://x.test/c> <me@x.test>',
  'a chip': `[Kira \\[the elder\\]](ow://character/${ID})`,
  'a chip in angle brackets with a title': `[Kira](<ow://character/${ID}> "elder")`,
  'a chip at a moment': `[Kira](ow://character/${ID}@12)`,
  'a definition': '[mill]: https://x.test/m_1 "At dusk"',
  'definitions and their links': 'By [the mill][m] and [oats].\n\n[m]: https://x.test/mill\n[oats]: <https://x.test/oats>\n[m]: https://x.test/again',
  'a footnote': 'Rain[^1] and snow[^2].\n\n[^1]: Later\n[^2]: It fell for days.',
  picture: 'See ![the *old* mill](https://x.test/m_1.png "At dusk"), ![](https://x.test/bare.png) and ![by name][m].',
  'a picture by its definition': '![the mill][pic]\n\n[pic]: https://x.test/p.png',
  'a picture in a link': '[![mill](https://x.test/p.png)](https://x.test/mill)',
  'a picture in bold': '**![mill](https://x.test/p.png)** stands',
  'a table': '| who | *where* |\n|:----|--:|\n| Kira | the_mill  |\n| [x](https://x.test/y) | `a \\| b` |',
  'a table of signs': '| + | ⭐ |\n|---|---|\n| - | — |',
  'a table of bare marks': '| + |\n|---|\n| - |',
  'a comment': '<!-- a note -->',
  'a comment of many lines': '<!-- a\n\nnote | of *many*\n-->',
  'a comment in a line': 'Rain <!-- check this --> fell.',
  'an empty comment': '<!-- -->',
  'a block of HTML': '<div align="center">\n\n**Rain** fell\n\n</div>',
  details: '<details>\n<summary>More</summary>\n\nHidden words.\n\n</details>',
  'HTML with a form': ['Rain<br>fell <b>hard</b> <a href="https://x.test/h">here</a>', 'Rain fell hard here https x test h'],
  'HTML with none': 'H<sub>2</sub>O <u>under</u> <span style="color:red">red</span> <kbd>Esc</kbd> <img src="https://x.test/i.png">',
  'a tag of nobody\'s': '<note src="https://x.test/a_b"> stays',
  'an address in the text': `See ow://character/kira_of_the_mill there.`,
  'a list of headings': '- # headed\n- > quoted\n-\n- oats',
  'an underline': '++under++',
  'pluses': 'C++ and D++ and ++under++',
  entities: ['Salt &amp; oats &lt;b&gt; &copy; 2 &#39;s', 'Salt oats b copy 2 39 s'],
  'an entity of an entity': 'Typed &amp;lt; here',
  'front matter': '---\ntitle: The mill\n---',
  'an unclosed comment': '<!-- never closed',
  'an unclosed fence': '```\nnever closed',
  escapes: '\\# no heading, 1912\\. It rained, \\*stars\\*, a\\_b',
  'other scripts': '| 名 | Ильмень |\n|---|---|\n| é |  عقار |',
};

const typedOf = (k: string | [string, string]): string => (typeof k === 'string' ? k : k[0]);
const saysOf = (k: string | [string, string]): string => (typeof k === 'string' ? k : k[1]);

const words = (text: string): string[] => text.match(/\[[ xX]\](?!\()|[\p{L}\p{N}]+/gu) ?? [];
const addresses = (text: string): string[] => text.match(/(?:https?|ow):\/\/[^\s)>\]"<|]+/g) ?? [];

/** What `there` lacks of what `says` says, each as often as it says it. */
function missing(says: string, there: string): string[] {
  const left = new Map<string, number>();
  for (const w of words(there)) left.set(w, (left.get(w) ?? 0) + 1);
  const out = words(says).filter(w => { const n = left.get(w) ?? 0; left.set(w, n - 1); return n < 1; });
  return [...out, ...addresses(says).filter(a => !there.includes(a))];
}

/** The story as saved after a letter typed at its end, and what the opening itself said. */
function typedIn(story: string): string {
  let said = 0;
  const h = mountWorkspaceEditor({ target: document.createElement('div'), initialMarkdown: story, onUpdate: () => { said++; } });
  try {
    expect(said).toBe(0);
    const before = h.getMarkdown();
    h.editor.commands.undo();
    expect(h.getMarkdown()).toBe(before);
    let end = 1;
    h.editor.state.doc.descendants((node, pos) => { if (node.isTextblock) end = pos + 1 + node.content.size; });
    h.editor.view.dispatch(h.editor.state.tr.insertText(' Q', end));
    expect(said).toBe(1);
    return h.getMarkdown();
  } finally {
    h.destroy();
  }
}

/** Opened, typed in and saved, and once more from what was saved. */
function twice(story: string, says: string): void {
  const once = typedIn(story);
  expect(missing(`${says} Q`, once), `${JSON.stringify(story)}\n->\n${JSON.stringify(once)}`).toEqual([]);
  const again = typedIn(once);
  expect(missing(`${says} Q Q`, again), `${JSON.stringify(story)}\n->\n${JSON.stringify(once)}\n->\n${JSON.stringify(again)}`).toEqual([]);
}

const quoted = (text: string): string => text.split('\n').map(l => (l ? `> ${l}` : '>')).join('\n');
const listed = (text: string): string => text.split('\n').map((l, i) => (i === 0 ? `- ${l}` : l ? `  ${l}` : '')).join('\n');

/** The sources that stand as typed in a story. */
const kept = (story: string): string[] => (readStory(story).content ?? [])
  .filter(n => n.attrs?.language === AS_TYPED).map(n => n.content![0].text!);

describe('a letter typed in a story takes nothing out of it', () => {
  for (const [name, kind] of Object.entries(KINDS)) {
    it(name, () => {
      const [typed, says] = [typedOf(kind), saysOf(kind)];
      twice(typed, says);
      twice(`${typed}\n\nAfter.`, `${says} After`);
      twice(`Before.\n\n${typed}`, `Before ${says}`);
      twice(`Before.\n\n${typed}\n\nAfter.`, `Before ${says} After`);
      twice(`Before.\n${typed}\nAfter.`, `Before ${says} After`);
      twice(`Before.\n\n${quoted(typed)}\n\nAfter.`, `Before ${says} After`);
      twice(`${listed(typed)}\n- After`, `${says} After`);
      twice(typed.replace(/\n/g, '\r\n'), says);
    });
  }

  it('stories of them at random', () => {
    let seed = 20261231;
    const roll = (n: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const kinds = Object.values(KINDS);
    const gaps = ['\n\n', '\n\n', '\n\n\n\n', '\n', '\n  \n'];
    const rounds = Number(process.env.STORY_ROUNDS ?? 300);
    for (let i = 0; i < rounds; i++) {
      let [story, says] = ['', ''];
      for (let n = 1 + roll(5); n > 0; n--) {
        const kind = kinds[roll(kinds.length)];
        const typed = [typedOf(kind), typedOf(kind), quoted(typedOf(kind)), listed(typedOf(kind)), listed(quoted(typedOf(kind)))][roll(5)];
        story += (story ? gaps[roll(gaps.length)] : '') + typed;
        says += ` ${saysOf(kind)}`;
      }
      twice(story, says);
    }
  });
});

describe('which blocks stand as typed', () => {
  const plain = ['paragraph', 'a hard break', 'heading', 'an underlined heading', 'bullets', 'numbers', 'letters as a list', 'numbers that all say one', 'ticks',
    'ticks far apart', 'numbered ticks', 'quote', 'rule', 'fenced code', 'indented code', 'link', 'bare addresses', 'a chip', 'a chip at a moment',
    'picture', 'HTML with a form', 'entities', 'a list of headings', 'front matter', 'escapes'];

  it('none that the editor has a form for', () => {
    for (const name of plain) expect(kept(typedOf(KINDS[name])), name).toEqual([]);
  });

  it('every other, whole and byte for byte', () => {
    for (const name of ['years as a list', 'a list from nought', 'a link with a title', 'a link with a space in its address',
      'a definition', 'a picture in a link', 'a picture in bold', 'a table', 'a table of signs', 'a table of bare marks', 'an underline', 'an address in the text', 'a comment', 'a comment of many lines', 'a comment in a line',
      'an empty comment', 'HTML with none', 'pluses', 'an entity of an entity', 'code in tildes that holds a fence']) {
      const typed = typedOf(KINDS[name]);
      expect(kept(typed), name).toEqual([typed]);
      expect(kept(`Before.\n\n${typed}\n\nAfter.`), name).toEqual([typed]);
      expect(serializeDocToMarkdown(readStory(`${typed}\n\nAfter.`)), name).toBe(`${typed}\n\nAfter.`);
    }
  });

  it('one the editor kit\'s own reader of lists failed on is read like any other', () => {
    expect(kept('One.\n\n> c. \nTwo.')).toEqual([]);
    expect(serializeDocToMarkdown(readStory('One.\n\n> c. \nTwo.'))).toMatch(/^One\.\n\n> c\.\s+(> )?Two\.$/);
  });

  it('two with no blank line between them are one; an empty line parts them', () => {
    const defs = '[a]: https://x.test/a\n[b]: https://x.test/b\n[a]: https://x.test/c';
    expect(kept(`See [a].\n\n${defs}\n\n<!-- c -->`)).toEqual([defs, '<!-- c -->']);
  });

  it('asking is one pass over the text, whatever stands in it', () => {
    const many = 200_000;
    const heavy = ['a'.repeat(5 * many), '<a href="'.repeat(many), '<a href="x">'.repeat(many), `<b${' '.repeat(5 * many)}`, 'a://_'.repeat(many), `a://${'_'.repeat(5 * many)}`,
      '1. '.repeat(many), '> - '.repeat(many), '&amp;'.repeat(many), '['.repeat(5 * many), '[ ]'.repeat(many), '<b></b>'.repeat(many), 'two words '.repeat(many)];
    const start = performance.now();
    for (const raw of heavy) {
      losesSomething({ type: 'paragraph', raw }, { formless: false, numbered: true, held: false }, `${raw} more`, () => []);
      pictureAlt(`![${raw}`);
      pictureAlt(`!${raw}`);
    }
    const blocks = Array.from({ length: 20_000 }, (_, i) => `| ${i} |`);
    const doc = { content: blocks.map(text => ({ type: 'codeBlock', attrs: { language: AS_TYPED }, content: [{ type: 'text', text }] })) };
    expect(keptSpans(blocks.join('\n\n'), doc).length).toBe(blocks.length);
    expect(keptSpans('| x |'.repeat(many), doc)).toEqual([]);
    // Squared, any one of them takes minutes.
    expect(performance.now() - start).toBeLessThan(15_000);
  });

  it('a table of 5,000 rows, and 5,000 definitions, are read in a moment and stand whole', () => {
    const table = `| who |\n|---|\n${Array.from({ length: 5000 }, (_, i) => `| Kira ${i} |`).join('\n')}`;
    const defs = Array.from({ length: 5000 }, (_, i) => `[d${i}]: https://x.test/${i}`).join('\n');
    const start = performance.now();
    expect(kept(`One.\n\n${table}\n\nTwo.\n\n${defs}`)).toEqual([table, defs]);
    expect(performance.now() - start).toBeLessThan(8_000);
  });

  it('white space at the end of its lines and round it stays its own', () => {
    const table = '  | a |  \n  |---|  \n  | b |  ';
    expect(normalizeStoryMarkdown(`One  \ntwo\n\n${table}\n\n\nThree`)).toBe(`One\ntwo\n\n${table}\n\nThree`);
  });
});
