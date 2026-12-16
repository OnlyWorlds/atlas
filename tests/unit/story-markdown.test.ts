/**
 * A story drawn by the standard's set (1.125.92): `renderProseFragment` is a
 * wrapper over the SDK's `markdownToHtml` with Atlas's own `owLink`, which
 * reads an address by the SDK's `readOwHref` (the one address rule the page
 * viewer reads too). Every reader of a story draws here: the compiled view,
 * the knowledge room, the share builder's prose, the preview's prose blocks
 * and circle entries. Each row here is red against the old renderer.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { JSONContent } from '@tiptap/core';

const seen = vi.hoisted(() => ({ addresses: [] as string[] }));
vi.mock('@onlyworlds/sdk', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@onlyworlds/sdk')>();
  return {
    ...sdk,
    readOwHref: ((href: unknown, has?: (id: string) => boolean) => {
      seen.addresses.push(String(href));
      // A reading no real address gives (the SDK admits only a type word and a UUID): the fallback chip must
      // still write it into its attributes as text.
      if (href === 'ow://character/forged') {
        return { type: 'character" onmouseover="x', id: '"><img src=x onerror=alert(1)>', idAsWritten: 'forged', moment: null, lens: null, lensAsWritten: null, heldId: null };
      }
      return has ? sdk.readOwHref(href, has) : sdk.readOwHref(href);
    }) as typeof sdk.readOwHref,
  };
});

import { renderProseFragment } from '../../src/middle/writing-compiled';
import { serializeDocToMarkdown } from '../../src/middle/writing-workspace-markdown';
import { buildPagePayload, type PagePayload } from '../../src/core/share-payload';
import { renderBlockView, renderPayloadPage } from '../../src/middle/share-page-render';
import type { PageBlock } from '../../src/core/sharing';
import type { Element } from '../../src/core/types';

const ADA = '0193a1c2-7d3e-7f00-8a11-0000000000a1';
const HARBOUR = '0193a1c2-7d3e-7f00-8a11-0000000000b1';
const GONE = '0193a1c2-7d3e-7f00-8a11-00000000dead';
const el = (id: string, name: string, type = 'character', extra: Record<string, unknown> = {}): Element =>
  ({ id, type, name, ...extra }) as unknown as Element;
const map = new Map<string, Element>([[ADA, el(ADA, 'Ada')], [HARBOUR, el(HARBOUR, 'Harbour', 'location')]]);

beforeEach(() => { seen.addresses.length = 0; });

describe('a chip: the element by the one address rule, the writer\'s label', () => {
  it('an element in the map is a chip with its id, its own type and the label', () => {
    const drawn = renderProseFragment(`Then [the old woman](ow://character/${ADA}) came.\nShe sat.`, map);
    const chip = drawn.querySelector<HTMLElement>('span.atlas-element-chip')!;
    expect(chip.dataset.id).toBe(ADA);
    expect(chip.dataset.type).toBe('character');
    expect(chip.textContent).toBe('the old woman');
    expect(drawn.innerHTML).toBe(`<p>Then <span class="atlas-element-chip" data-id="${ADA}" data-type="character">the old woman</span> came.\nShe sat.</p>`);
  });

  it('a wrong type word chips the element with its own type, never the address\'s', () => {
    const chip = renderProseFragment(`[Ada](ow://location/${ADA})`, map).querySelector<HTMLElement>('.atlas-element-chip')!;
    expect(chip.dataset.id).toBe(ADA);
    expect(chip.dataset.type).toBe('character');
  });

  it('an id in capitals names the element held lowercase; one held as written wins', () => {
    const cell = renderProseFragment(`| who |\n|---|\n| [Ada](ow://character/${ADA.toUpperCase()}) |`, map).querySelector('td');
    expect(cell?.querySelector<HTMLElement>('.atlas-element-chip')?.dataset.id).toBe(ADA);
    const both = new Map(map);
    both.set(ADA.toUpperCase(), el(ADA.toUpperCase(), 'Ada in capitals'));
    expect(renderProseFragment(`[Ada](ow://character/${ADA.toUpperCase()})`, both).querySelector<HTMLElement>('.atlas-element-chip')?.dataset.id).toBe(ADA.toUpperCase());
  });

  it("'chip' mode: an element not in the map is the label-fallback chip, the reading's id and type", () => {
    const chip = renderProseFragment(`# Then [gone](ow://character/${GONE.toUpperCase()})`, map).querySelector<HTMLElement>('h3 > .atlas-element-chip')!;
    expect(chip.dataset.id).toBe(GONE);
    expect(chip.dataset.type).toBe('character');
    expect(chip.textContent).toBe('gone');
  });

  it("'chip' mode: the fallback writes the reading into its attributes as text, whatever it holds", () => {
    const drawn = renderProseFragment('[gone](ow://character/forged)', map);
    expect(drawn.querySelector('img, [onmouseover]')).toBeNull();
    const chip = drawn.querySelector<HTMLElement>('.atlas-element-chip')!;
    expect(chip.dataset.id).toBe('"><img src=x onerror=alert(1)>');
    expect(chip.dataset.type).toBe('character" onmouseover="x');
    expect(chip.textContent).toBe('gone');
  });

  it("'text' mode: an element not in the map is its label, and nothing of the address", () => {
    const drawn = renderProseFragment(`- one\n  See [Ghost](ow://character/${GONE}@4) and [her](ow://character/${GONE}).`, map, { unresolved: 'text' });
    expect(drawn.innerHTML).toBe('<ul><li>one\nSee Ghost and her.</li></ul>');
    expect(drawn.outerHTML).not.toMatch(/dead|data-id|atlas-element-chip|ow:/);
  });

  it('only an ow:// address reaches the address reader; every other is a web link or its label', () => {
    const md = `[a](https://a.test) [b](http://b.test) [c](mailto:c@d.e) [d](#top) [e](javascript:alert(1)) [f](data:text/html,x)`
      + ` [g](/w/x/character/${ADA}) [h](./${ADA}) [i](ow://character/${ADA}) [j](OW://character/${ADA})`;
    const drawn = renderProseFragment(md, map);
    expect(seen.addresses.every(a => /^ow:\/\//i.test(a))).toBe(true);
    expect(seen.addresses).toContain(`ow://character/${ADA}`);
    expect([...drawn.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(['https://a.test', 'http://b.test']);
    expect(drawn.querySelectorAll('.atlas-element-chip')).toHaveLength(1);
  });
});

describe('a line break: Shift+Enter in the writing room reaches a reader as a newline, and keeps its line', () => {
  it('the writing room stores a hard break as a bare newline, drawn in its paragraph with no <br>', () => {
    const doc: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Roses are red' }, { type: 'hardBreak' }, { type: 'text', text: 'Violets are blue' },
    ] }] };
    const story = serializeDocToMarkdown(doc);
    expect(story).toBe('Roses are red\nViolets are blue');
    const drawn = renderProseFragment(story, map);
    expect(drawn.innerHTML).toBe('<p>Roses are red\nViolets are blue</p>');
  });

  it('a two-space or backslash hard break from elsewhere is a <br>; a lone \\r is a line ending', () => {
    expect(renderProseFragment('a  \nb', map).innerHTML).toBe('<p>a<br>b</p>');
    expect(renderProseFragment('a\\\nb', map).innerHTML).toBe('<p>a<br>b</p>');
    expect(renderProseFragment('a\r\rb', map).innerHTML).toBe('<p>a</p><p>b</p>');
  });

  it('no line or word is lost: a list item\'s second line and the text after a list', () => {
    const drawn = renderProseFragment('- one\n  more of one\n- two\nafter', map);
    expect(drawn.innerHTML).toBe('<ul><li>one\nmore of one</li><li>two\nafter</li></ul>');
  });
});

describe('a table through each of the share room\'s three story readers', () => {
  const TABLE = `| who | where |\n|---|---|\n| [Ada](ow://character/${ADA}) | [the harbour](ow://location/${HARBOUR}) |`;
  const cellsOf = (root: HTMLElement): string[] => [...root.querySelectorAll('.atlas-md-table td')].map(td => td.innerHTML);
  const want = [
    `<span class="atlas-element-chip" data-id="${ADA}" data-type="character">Ada</span>`,
    `<span class="atlas-element-chip" data-id="${HARBOUR}" data-type="location">the harbour</span>`,
  ];

  it('the builder\'s prose block', () => {
    const block = { id: 'b1', kind: 'prose', markdown: TABLE, richtextJson: null } as PageBlock;
    expect(cellsOf(renderBlockView(block, map))).toEqual(want);
  });

  it('the preview\'s prose block and circle entry', () => {
    const CIRCLE = '0193a1c2-7d3e-7f00-8a11-0000000000c1';
    const ENTRY = '0193a1c2-7d3e-7f00-8a11-0000000000e1';
    const world = [
      ...map.values(),
      el(CIRCLE, 'the party', 'collective', { subtype: 'circle', characters: [] }),
      el(ENTRY, 'what they know', 'narrative', { subtype: 'knowledge', collectives: [CIRCLE], story: TABLE }),
    ];
    const page = {
      id: '0193a1c2-7d3e-7f00-8a11-0000000000f1', type: 'narrative', name: 'page', subtype: 'page',
      atlas_page_blocks: [
        { id: 'b1', kind: 'prose', markdown: TABLE },
        { id: 'b2', kind: 'circle', knowerId: CIRCLE },
        { id: 'b3', kind: 'element-card', elementId: ADA, variant: 'compact', fields: [] },
        { id: 'b4', kind: 'element-card', elementId: HARBOUR, variant: 'compact', fields: [] },
      ],
      atlas_page_refs: [CIRCLE, ADA, HARBOUR],
    } as unknown as Element;
    const view = renderPayloadPage(buildPagePayload(page, world) as PagePayload);
    const proses = [...view.querySelectorAll<HTMLElement>('.atlas-writing-compiled-prose')];
    expect(proses).toHaveLength(2);
    expect(proses[0].closest('.atlas-share-circle')).toBeNull();
    expect(proses[1].closest('.atlas-share-circle-entry')).not.toBeNull();
    for (const p of proses) expect(cellsOf(p)).toEqual(want);
  });
});

describe('the allowlist holds under a fuzz, in both modes', () => {
  const TOKENS = [
    '<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '<a href="javascript:alert(1)">x</a>', '<b>', '</p>',
    '[x](javascript:alert(1))', '[x](data:text/html,<b>)', '[x](vbscript:x)', '![p](https://example.com/p.png)',
    `![c](ow://character/${ADA})`, `[a](ow://character/${ADA})`, `[g](ow://character/${GONE})`, `[q](ow://character/${ADA}" onclick="x)`,
    `[t](ow://character/${ADA} "t'\\"")`, '[m](mailto:a@b.c)', '[h](#x)', '[w](https://w.test/?a=1&b="2")', '"', "'", '&', '\\',
    '', '', '0', '`', '```', '**', '*', '_', '__', '~~', '#', '## ', '> ', '- ', '1. ', '1990. ', '|', '|---|',
    '---', '***', '\n', '\n\n', '  \n', ' ', 'word', '<', '>', '](', '[', ']', '(', ')', 'ow://', 'OW://character/',
  ];
  const TAGS = new Set(['div', 'p', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'ul', 'ol', 'li', 'blockquote', 'code', 'pre',
    'hr', 'br', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'span']);
  let seed = 125091;
  const rand = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };

  for (const mode of ['chip', 'text'] as const) {
    it(`'${mode}': no element or attribute off the list, no href but http(s), no id but the map's in 'text'`, () => {
      for (let i = 0; i < 1500; i++) {
        let md = '';
        for (let k = 0, n = 1 + rand(14); k < n; k++) md += TOKENS[rand(TOKENS.length)];
        const root = renderProseFragment(md, map, { unresolved: mode });
        for (const node of root.querySelectorAll('*')) {
          const tag = node.tagName.toLowerCase();
          expect(TAGS.has(tag), `${tag} from ${JSON.stringify(md)}`).toBe(true);
          for (const attr of [...node.attributes]) {
            const ok = (tag === 'a' && ['href', 'target', 'rel'].includes(attr.name))
              || (tag === 'span' && ['class', 'data-id', 'data-type'].includes(attr.name))
              || (tag === 'div' && attr.name === 'class' && attr.value === 'atlas-md-table')
              || (tag === 'ol' && attr.name === 'start' && /^\d+$/.test(attr.value));
            expect(ok, `${tag} ${attr.name}="${attr.value}" from ${JSON.stringify(md)}`).toBe(true);
          }
          if (tag === 'a') expect(node.getAttribute('href'), JSON.stringify(md)).toMatch(/^https?:\/\//);
          if (tag === 'span') {
            expect(node.getAttribute('class')).toBe('atlas-element-chip');
            if (mode === 'text') expect(map.has(node.getAttribute('data-id') ?? ''), JSON.stringify(md)).toBe(true);
          }
        }
        // An address the source holds as text (a link escaped or cut short) stays text; none reaches an attribute.
        if (mode === 'text') {
          for (const node of root.querySelectorAll('*')) {
            for (const attr of [...node.attributes]) expect(attr.value, JSON.stringify(md)).not.toContain(GONE);
          }
        }
      }
    });
  }
});
