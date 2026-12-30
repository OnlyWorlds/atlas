/**
 * The beginning of a text as it reads (`core/excerpt.ts`), and the places that show one: the card under the Web, a
 * dot's tooltip, a map pin's, the card of a name in the writing room, a chart's card.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { excerpt } from '../../src/core/excerpt';
import * as words from '../../src/middle/writing-word-count';
import { patchSlice } from '../../src/core/state';
import { mountContextGraph } from '../../src/tabs/right/context-pane-graph';
import { mountContextPreview } from '../../src/tabs/right/context-pane-preview';
import { buildPinTooltipHtml } from '../../src/tabs/right/map-tab-tooltip';
import { extractTemporalNodes } from '../../src/visualization/timeline/data-normalizer';
import type { Element } from '../../src/core/types';

const TOWN = '068e5012-d77c-799d-8000-000000000001';
const LINK = `[Syrakousai](ow://location/${TOWN})`;

describe('what it reads', () => {
  it.each([
    ['a link is its label', `Born in ${LINK}, on the **harbour**.`, 'Born in Syrakousai, on the harbour.'],
    ['a picture its words', 'See ![the map](https://x.y/m.png) here', 'See the map here'],
    ['headings, lists and lines run on', '# The coast\n\n- salt\n- `tin`\r\n\n> wind', 'The coast salt tin wind'],
    ['an escaped mark is itself', '1912\\. It rained \\*hard\\*, \\[sic\\]', '1912. It rained *hard*, [sic]'],
    ['a link in a code span', 'Type `[x](y)` and `b`', 'Type x and b'],
    ['a year that opens it is no list', '1912. It rained.', '1912. It rained.'],
    ['nor is a number alone', '7. The seventh son.\nHe left.', '7. The seventh son. He left.'],
    ['a list is one, a blank line in it or not', 'First:\n1. salt\n\n2. tin\n1912. A year', 'First: salt tin 1912. A year'],
    ['nothing', '  \n ', ''], ['no text', 7, ''], ['none', undefined, ''],
  ])('%s', (_what, prose, out) => { expect(excerpt(prose, 80)).toBe(out); });

  it('without a mark in it, it is not read for any, and says the same', () => {
    const read = vi.spyOn(words, 'markdownToPlainText');
    const plain = 'The harbour lies low - a mile of it.\n  Nobody goes there; 12.5 ships a year, #1 of the coast. '.repeat(20);
    expect(excerpt(plain, 220)).toBe(`${plain.replace(/\s+/g, ' ').slice(0, 219).trimEnd()}…`);
    expect(excerpt(plain.repeat(100), 220)).toBe(excerpt(plain, 220));
    expect(excerpt('Short.', 220)).toBe('Short.');
    expect(read).not.toHaveBeenCalled();
    // A first piece with next to nothing in it is not all there is.
    expect(excerpt(`One${' '.repeat(6000)}two`, 220)).toBe('One two');
    for (const mark of ['*a*', '`a`', '[a](b)', 'a\n# b', 'a\n > b', 'a\n- b', '+ a', 'a\n---', 'a\\*', '1. a\n2. b']) { read.mockClear(); excerpt(mark, 220); expect(read, mark).toHaveBeenCalled(); }
    read.mockRestore();
  });

  it('is cut at its length, the "…" within it, after the marks are gone', () => {
    expect(excerpt('abcdef', 6)).toBe('abcdef');
    expect(excerpt('abcdefg', 6)).toBe('abcde…');
    expect(excerpt(`${LINK} abc`, 14)).toBe('Syrakousai abc');
    expect(excerpt('abcd efgh', 6)).toBe('abcd…');
  });

  it('never in the middle of a character that takes two', () => {
    for (let max = 3; max < 12; max++) expect(excerpt('a🗝🗝🗝🗝🗝🗝', max), String(max)).toMatch(/^a(🗝)*…$/u);
  });

  it('a long text reads as the whole of it would, wherever a first piece ends', () => {
    const tail = ` ${'and so on '.repeat(100_000)}`;
    const whole = (s: string) => excerpt(s.slice(0, 7000), 200);
    for (const pad of [3900, 4000, 4060, 4080, 4096]) {
      // Links and blanks fill the first piece, and one link lies over its end.
      const start = `${LINK}${' '.repeat(pad - LINK.length)}${LINK} was`;
      expect(excerpt(start + tail, 200)).toBe(whole(start + tail));
    }
    // An address longer than any first piece.
    const picture = `![A map](data:image/png;base64,${'A'.repeat(60_000)}) of the coast${tail}`;
    expect(excerpt(picture, 30)).toBe('A map of the coast and so on…');
  });
});

describe('where one is shown', () => {
  beforeAll(() => {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
  });
  afterEach(() => { document.body.innerHTML = ''; });
  const said = `Born in ${LINK}, **the** town.`;
  const el = { id: '068e5012-d77c-799d-8000-000000000002', type: 'character', name: 'Ada', description: said, birth_date: 12 } as unknown as Element;

  it('a pin\'s tooltip, a dot\'s, the card under the Web and a chart\'s card', () => {
    patchSlice('registry', { worlds: [{ id: 'w', name: 'W', where: 'folder', state: 'local-only' }] } as never);
    patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
    patchSlice('data', { elements: [el] } as never);
    const host = document.body.appendChild(document.createElement('div'));
    const g = mountContextGraph({ host, subject: el, onSelect: () => {}, hopDepth: 1 });
    const shown = [host.querySelector<HTMLElement>('.atlas-context-graph-node')!.title, buildPinTooltipHtml(el), extractTemporalNodes([el])[0].snippet ?? ''];
    g.destroy();
    const card = mountContextPreview({ host, subject: el, mode: 'element', onClose: () => {} });
    card.show(el);
    shown.push(host.querySelector('.atlas-context-preview-desc')!.textContent!);
    for (const s of shown) {
      expect(s).toContain('Born in Syrakousai, the town.');
      expect(s).not.toMatch(/ow:|\*\*/);
    }
  });

  it('markup in it stays text in a pin\'s tooltip', () => {
    expect(buildPinTooltipHtml({ ...el, description: '[<img src=x>](https://x.y) \\<b>' } as Element)).toContain('&lt;img src=x&gt; &lt;b&gt;');
  });
});
