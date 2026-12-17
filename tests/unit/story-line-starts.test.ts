/**
 * A line the writing room holds as text stays a line to every Markdown reader, whatever it starts with:
 * the compiled view, the knowledge room, a published page (all the SDK's renderer) and the editor's own
 * parser. And a story saved before the escape is still Atlas's own save.
 */
import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { renderProseFragment } from '../../src/middle/writing-compiled';
import { serializeDocToMarkdown, storyForReaders } from '../../src/middle/writing-workspace-markdown';
import { normalizeStoryMarkdown, storyOutranksSidecar } from '../../src/middle/story-sidecar';
import { authoritativeHalf } from '../../src/middle/writing-bulk-link';
import { countMarkdownWords } from '../../src/middle/writing-word-count';
import { scoreElementMatch } from '../../src/core/element-search';
import { boxTextOf } from '../../src/core/strand-journey';
import type { Element } from '../../src/core/types';

const t = (text: string, marks?: JSONContent['marks']): JSONContent => (marks ? { type: 'text', text, marks } : { type: 'text', text });
const br: JSONContent = { type: 'hardBreak' };
const block = (type: string, ...content: JSONContent[]): JSONContent => ({ type, content });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
/** A paragraph of lines, a Shift+Enter between each two. */
const lines = (...ls: string[]): JSONContent => block('paragraph', ...ls.flatMap((l, i) => (i ? [br, t(l)] : [t(l)])));
const html = (story: string): string => renderProseFragment(story, new Map()).innerHTML;
const inText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Each start that a reader takes for a block, and the story it is written as. */
const STARTS: [string, string[], string][] = [
  ['a list item', ['one', '- two'], 'one\n\\- two'],
  ['a list item by a plus', ['one', '+ two'], 'one\n\\+ two'],
  ['a numbered item', ['one', '1. two'], 'one\n1\\. two'],
  ['a year', ['one', '1912. It rained'], 'one\n1912\\. It rained'],
  ['a numbered item by a bracket', ['one', '1) two'], 'one\n1\\) two'],
  ['a heading', ['one', '# two'], 'one\n\\# two'],
  ['a deep heading', ['one', '###### two'], 'one\n\\###### two'],
  ['a quote', ['one', '> two'], 'one\n\\> two'],
  ['a quote with no space', ['one', '>two'], 'one\n\\>two'],
  ['a fence', ['one', '~~~', 'two'], 'one\n\\~\\~\\~\ntwo'],
  ['a rule', ['one', '---'], 'one\n\\---'],
  ['a spaced rule', ['one', '- - -'], 'one\n\\- - -'],
  ['an underlined heading', ['one', '==='], 'one\n\\==='],
  ['a lone dash', ['one', '-'], 'one\n\\-'],
  ['a table', ['a | b', '--|--', '1 | 2'], 'a | b\n\\--|--\n1 | 2'],
  ['a table with outer pipes', ['|a|b|', '|:-|-:|', '|1|2|'], '|a|b|\n\\|:-|-:|\n|1|2|'],
  ['an indented item', ['one', '  - two'], 'one\n  \\- two'],
  ['the first line', ['- one', 'two'], '\\- one\ntwo'],
];

describe('a line that starts as a block would is written so it reads as a line', () => {
  for (const [name, ls, story] of STARTS) {
    it(name, () => {
      const d = doc(lines(...ls));
      expect(serializeDocToMarkdown(d)).toBe(story);
      expect(html(story)).toBe(`<p>${inText(ls.map((l) => l.trim()).join('\n'))}</p>`);
      // the editor, given the story alone, writes the same story back
      expect(normalizeStoryMarkdown(story)).toBe(story);
    });
  }

  it('a line that only looks near one is written as typed', () => {
    for (const l of ['-two', '#two', '1.two', '1912', '– two', '— two', 'two - three', 'two # three', '12345678901. two', '~5 km', '~ two', '= two', '|two|']) {
      expect(serializeDocToMarkdown(doc(lines('one', l)))).toBe(`one\n${l}`);
    }
  });

  it('the start is read over the marks: a dash before a bold word, a number in bold', () => {
    const dash = serializeDocToMarkdown(doc(block('paragraph', t('one'), br, t('- '), t('two', [{ type: 'bold' }]))));
    expect(dash).toBe('one\n\\- **two**');
    expect(html(dash)).toBe('<p>one\n- <strong>two</strong></p>');
    const bold = serializeDocToMarkdown(doc(block('paragraph', t('1', [{ type: 'bold' }]), t('. two'))));
    expect(bold).toBe('**1**. two');
  });

  it('inside a list item, a quote and a heading, whose own marks stay', () => {
    const item = serializeDocToMarkdown(doc(block('bulletList', block('listItem', lines('one', '- two')))));
    expect(item).toBe('- one\n  \\- two');
    expect(html(item)).toBe('<ul><li>one\n- two</li></ul>');
    const quote = serializeDocToMarkdown(doc(block('blockquote', lines('one', '# two'))));
    expect(quote).toBe('> one\n> \\# two');
    expect(html(quote)).toBe('<blockquote><p>one\n# two</p></blockquote>');
    const head = serializeDocToMarkdown(doc({ ...block('heading', t('- one'), br, t('- two')), attrs: { level: 2 } }));
    expect(head).toBe('## - one\n\\- two');
  });

  it('two tildes typed are text, a struck-out run keeps its own', () => {
    const typed = serializeDocToMarkdown(doc(lines('a ~~b~~ c')));
    expect(typed).toBe('a \\~\\~b\\~\\~ c');
    expect(html(typed)).toBe('<p>a ~~b~~ c</p>');
    expect(normalizeStoryMarkdown(typed)).toBe(typed);
    const struck = serializeDocToMarkdown(doc(block('paragraph', t('b', [{ type: 'strike' }]), t(' c'))));
    expect(struck).toBe('~~b~~ c');
    expect(storyForReaders('a ~~b~~ c', doc(lines('a ~~b~~ c')))).toBe(typed);
  });

  it('code is written as typed: no escape shows in it, and a backtick inside is fenced', () => {
    const code = (text: string): string => serializeDocToMarkdown(doc(block('paragraph', t(text, [{ type: 'code' }]))));
    const drawn: [string, string][] = [
      ['snake_case', '`snake_case`'], ['2*3*4', '`2*3*4`'], ['C:\\x', '`C:\\x`'], ['a~~b~~', '`a~~b~~`'],
      ['a`b', '``a`b``'], ['`a`', '`` `a` ``'],
    ];
    for (const [text, story] of drawn) {
      expect(code(text)).toBe(story);
      expect(html(story)).toBe(`<p><code>${text}</code></p>`);
      expect(html(normalizeStoryMarkdown(story))).toBe(`<p><code>${text}</code></p>`);
    }
    expect(code('it was\n1912. It rained')).toBe('`it was 1912. It rained`');
    const before = doc(block('paragraph', t('say '), t('snake_case', [{ type: 'code' }])));
    expect(storyForReaders('say `snake\\_case`', before)).toBe('say `snake_case`');
    expect(storyOutranksSidecar(before, 'say `snake\\_case`')).toBe(false);
  });

  it('real blocks keep their marks', () => {
    const d = doc(
      { ...block('heading', t('Head')), attrs: { level: 1 } },
      block('bulletList', block('listItem', lines('a')), block('listItem', lines('b'))),
      { ...block('orderedList', block('listItem', lines('c'))), attrs: { start: 1 } },
      block('blockquote', lines('d')), { type: 'horizontalRule' }, { type: 'codeBlock', content: [t('- e')] },
    );
    expect(serializeDocToMarkdown(d)).toBe('# Head\n\n- a\n- b\n\n1. c\n\n> d\n\n---\n\n```\n- e\n```');
  });

  it('any paragraph of such pieces draws as one paragraph with its text, and the editor gives it back', () => {
    const pieces = ['-', '+', '#', '##', '>', '1.', '22)', '~~~', '---', '===', '|', ':-', '--|--', 'word', 'a | b', ' '];
    let seed = 7;
    const next = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    for (let i = 0; i < 400; i++) {
      const ls = Array.from({ length: 1 + next(4) }, () => Array.from({ length: 1 + next(4) }, () => pieces[next(pieces.length)]).join(next(2) ? ' ' : ''))
        .map((l) => l.trim()).filter(Boolean);
      if (!ls.length) continue;
      const d = doc(lines(...ls));
      const story = serializeDocToMarkdown(d);
      const root = renderProseFragment(story, new Map());
      expect([...root.children].map((c) => c.tagName), story).toEqual(['P']);
      expect(root.textContent!.replace(/\s+/g, ' '), story).toBe(ls.join(' ').replace(/\s+/g, ' '));
      expect(normalizeStoryMarkdown(story), story).toBe(story);
    }
  });
});

describe('a reader of the raw story reads past its escapes', () => {
  const side = doc(lines('It was', '1912. It rained'));
  const scene = { id: 'n1', type: 'narrative', name: 'Rain', story: serializeDocToMarkdown(side), atlas_richtext_json: side } as unknown as Element;

  it('the search finds it as typed and shows it as typed', () => {
    expect(scoreElementMatch(scene, '1912. it')).toEqual({ score: 30, snippet: 'It was\n1912. It rained' });
  });

  it('the search finds a backslash the writer typed, in code or in another tool\'s text', () => {
    const share = doc(block('paragraph', t('at '), t('\\\\srv', [{ type: 'code' }])));
    const el = (story: string): Element => ({ id: 'n', type: 'narrative', name: 'x', story }) as unknown as Element;
    expect(scoreElementMatch(el(serializeDocToMarkdown(share)), '\\\\srv')?.score).toBe(30);
    expect(scoreElementMatch(el('see C:\\.ssh'), 'c:\\.ssh')?.score).toBe(30);
  });

  it('Home\'s strand box shows it as typed; a story typed in a card keeps its backslash', () => {
    expect(boxTextOf(scene)).toBe('It was\n1912. It rained');
    expect(boxTextOf({ id: 'n2', type: 'narrative', story: 'a \\- b' } as unknown as Element)).toBe('a \\- b');
  });

  it('the word count agrees with the editor on code and escaped starts', () => {
    const count = (d: JSONContent): number => countMarkdownWords(serializeDocToMarkdown(d));
    const coded = (text: string): JSONContent => doc(block('paragraph', t('x '), t(text, [{ type: 'code' }]), t(' y')));
    expect(count(coded('`a b`'))).toBe(4);
    expect(count(coded('a ` b'))).toBe(5);
    expect(count(coded('snake_case'))).toBe(3);
    expect(count(side)).toBe(5);
    expect(countMarkdownWords('C:\\\\`a b` and `c d`')).toBe(5);
    expect(countMarkdownWords('C:\\`a b` and')).toBe(3);
    // many runs of many lengths, and a long span with a space at one edge: one pass each
    const t0 = performance.now();
    countMarkdownWords(Array.from({ length: 3000 }, (_, i) => '`'.repeat(1 + (i % 700))).join(' '));
    countMarkdownWords(`\` ${'a '.repeat(100_000)}b\``);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe('a story saved before the escape', () => {
  const sidecar = doc(lines('- Where to?', '- The harbour.'), lines('1912. It rained.'));
  const BEFORE = '- Where to?\n- The harbour.\n\n1912. It rained.';

  it('is Atlas\'s own save, read as the sidecar written now', async () => {
    const now = serializeDocToMarkdown(sidecar);
    expect(now).toBe('\\- Where to?\n\\- The harbour.\n\n1912\\. It rained.');
    expect(storyForReaders(BEFORE, sidecar)).toBe(now);
    expect(storyOutranksSidecar(sidecar, BEFORE)).toBe(false);
    expect(await authoritativeHalf(BEFORE, sidecar)).toBe('sidecar');
    expect(html(storyForReaders(BEFORE, sidecar))).toBe('<p>- Where to?\n- The harbour.</p><p>1912. It rained.</p>');
  });

  it('is still Atlas\'s own with its white space touched by another tool', async () => {
    const saves: [JSONContent, string][] = [
      [sidecar, BEFORE], [doc(lines('1912. It rained')), '1912. It rained'], [doc(lines('# x')), '# x'], [doc(lines('> x')), '> x'],
      [doc(lines('one', '- two')), 'one\n- two'], [doc(lines('a ~~b~~')), 'a ~~b~~'],
    ];
    for (const [side, story] of saves) {
      for (const touched of [`${story}\n`, `\n${story}`, story.replace(/\n/g, '\r\n')]) {
        expect(storyOutranksSidecar(side, touched), JSON.stringify(touched)).toBe(false);
        expect(await authoritativeHalf(touched, side)).toBe('sidecar');
      }
    }
  });

  it('an outside edit is seen where the editor\'s parser drops the text it is in', () => {
    const table = doc(lines('One.'), lines('Name | Age', '--- | ---', 'Kira | 30'));
    const saved = 'One.\n\nName | Age\n--- | ---\nKira | 30';
    expect(storyOutranksSidecar(table, `${saved}\n`)).toBe(false);
    expect(storyOutranksSidecar(table, saved.replace('30', '31'))).toBe(true);
    expect(storyOutranksSidecar(doc(lines('- a <!-- todo -->')), '- a <!-- done -->')).toBe(true);
  });

  it('beside a sidecar that cannot be read, the story is drawn as it is', () => {
    const damaged: unknown[] = [{ type: 'doc', content: [null] }, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 5 }] }] },
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [null] }] }] }, [], {}, 'x', 5];
    for (const side of damaged) expect(storyForReaders('- a', side), JSON.stringify(side)).toBe('- a');
  });

  it('an outside edit of it still wins, and a story with no sidecar is read as it is', () => {
    const edited = BEFORE.replace('harbour', 'inn');
    expect(storyForReaders(edited, sidecar)).toBe(edited);
    expect(storyOutranksSidecar(sidecar, edited)).toBe(true);
    expect(storyForReaders(BEFORE, null)).toBe(BEFORE);
    expect(storyForReaders(BEFORE, undefined)).toBe(BEFORE);
  });

  it('and each chip escape Atlas shipped beside it is found too', () => {
    const ID = '0192a000-0000-7000-8000-000000000001';
    const both = doc(block('paragraph', t('- '), { type: 'elementChip', attrs: { id: ID, type: 'character', label: '[x](y)' } }));
    const now = `\\- [\\[x\\]\\(y)](ow://character/${ID})`;
    expect(serializeDocToMarkdown(both)).toBe(now);
    for (const label of ['\\[x\\]\\(y)', '\\[x\\](y)', '[x\\](y)']) {
      const then = `- [${label}](ow://character/${ID})`;
      expect(storyForReaders(then, both), label).toBe(now);
      expect(storyOutranksSidecar(both, then), label).toBe(false);
    }
  });
});
