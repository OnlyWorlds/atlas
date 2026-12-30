/**
 * The beginning of a text as it reads (`core/excerpt.ts`), and the places that show one: the card under the Web, a
 * dot's tooltip, a map pin's, the card of a name in the writing room, a chart's card.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { excerpt } from '../../src/core/excerpt';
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
    ['nothing', '  \n ', ''], ['no text', 7, ''], ['none', undefined, ''],
  ])('%s', (_what, prose, out) => { expect(excerpt(prose, 80)).toBe(out); });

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
