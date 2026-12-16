/**
 * World data is untrusted (folders anyone can write, AI
 * output, imported envelopes). These lock the helpers that turn it into HTML.
 */
import { describe, it, expect } from 'vitest';
import { escapeText, escapeAttr, isHexColour, hexColourOr, finiteOr } from '../../src/core/dom-utils';
import { parseWorldStyles } from '../../src/core/world-styles';
import { renderProseFragment } from '../../src/middle/writing-compiled';
import { renderPayloadCard, openPinModal } from '../../src/middle/share-page-render';
import type { PayloadElementEntry } from '../../src/core/share-payload';

describe('escapeText is safe in attribute values and total', () => {
  it('escapes quotes, so a value cannot break out of attr="…"', () => {
    const hostile = 'x" autofocus onfocus="alert(1)';
    const host = document.createElement('div');
    host.innerHTML = `<input value="${escapeText(hostile)}">`;
    const input = host.querySelector('input')!;
    expect(input.getAttribute('onfocus')).toBeNull();
    expect(input.hasAttribute('autofocus')).toBe(false);
    expect(input.value).toBe(hostile);
  });

  it('single quotes too', () => {
    const host = document.createElement('div');
    host.innerHTML = `<span title='${escapeText("a' onmouseover='x")}'></span>`;
    expect(host.querySelector('span')!.getAttribute('onmouseover')).toBeNull();
  });

  it('never throws on a non-string (a numeric name from a foreign folder)', () => {
    expect(escapeText(1453)).toBe('1453');
    expect(escapeText(null)).toBe('');
    expect(escapeText(undefined)).toBe('');
    expect(escapeAttr({})).toBe('[object Object]');
  });

  it('round-trips ordinary text through innerHTML unchanged', () => {
    const s = `Rachmaninov's "Prelude" & <co>`;
    const host = document.createElement('div');
    host.innerHTML = escapeText(s);
    expect(host.textContent).toBe(s);
  });
});

describe('colours and numbers from world files', () => {
  it('accepts only #rrggbb', () => {
    expect(isHexColour('#22d3ee')).toBe(true);
    expect(isHexColour('red')).toBe(false);
    expect(isHexColour('"><img src=x onerror=alert(1)>')).toBe(false);
    expect(isHexColour('red;position:fixed;inset:0')).toBe(false);
    expect(isHexColour(123)).toBe(false);
    expect(hexColourOr('#ABCDEF', '#000000')).toBe('#ABCDEF');
    expect(hexColourOr('javascript:1', '#000000')).toBe('#000000');
  });

  it('finiteOr keeps numbers and numeric strings, drops the rest', () => {
    expect(finiteOr(3, 0)).toBe(3);
    expect(finiteOr('7', 0)).toBe(7);
    expect(finiteOr('<img src=x>', 0)).toBe(0);
    expect(finiteOr('', 5)).toBe(5);
    expect(finiteOr(NaN, 1)).toBe(1);
    expect(finiteOr(Infinity, 1)).toBe(1);
  });

  it('parseWorldStyles drops hostile visuals but keeps the rule', () => {
    const styles = parseWorldStyles({
      rules: [
        { type: 'zone', supertype: 'River', color: '"><img src=x onerror=alert(1)>', weight: 'x', dash: 'url(x)', fill_opacity: 7 },
        { type: 'zone', supertype: 'Route', color: 'red;position:fixed', label_priority: 'yes' },
        { type: 'zone', supertype: 'Chora', color: '#f59e0b', weight: 3, dash: 'dashed', fill_opacity: 0.3, label_priority: true },
      ],
    });
    expect(styles.rules).toHaveLength(3);
    const [river, route, chora] = styles.rules;
    expect(river.color).toBeUndefined();
    expect(river.weight).toBeUndefined();
    expect(river.dash).toBeUndefined();
    expect(river.fill_opacity).toBe(1);
    expect(route.color).toBeUndefined();
    expect(route.label_priority).toBeUndefined();
    expect(chora).toEqual({ type: 'zone', supertype: 'Chora', color: '#f59e0b', weight: 3, dash: 'dashed', fill_opacity: 0.3, label_priority: true });
  });
});

describe('compiled prose links', () => {
  it('a query-string link keeps a single &amp; (was double-escaped)', () => {
    const el = renderProseFragment('see [the map](https://example.com/?a=1&b=2)', new Map());
    const a = el.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://example.com/?a=1&b=2');
  });

  it('a quote in a link url cannot add an attribute', () => {
    const el = renderProseFragment('[x](https://e.com/"onmouseover="alert(1))', new Map());
    const a = el.querySelector('a');
    expect(a?.getAttribute('onmouseover') ?? null).toBeNull();
  });

  // A story drawn by the standard's set (1.125.92): a stranger's HTML, a script link and the renderer's own
  // marker characters are text, in both modes, as the compiled view and a shared page draw them.
  it('a story holding <img onerror>, <script>, a javascript: link and the marker characters draws them as text', () => {
    const story = '<img src=x onerror="alert(1)"> <script>alert(1)</script> [x](javascript:alert(1))  0  0';
    for (const mode of ['chip', 'text'] as const) {
      const el = renderProseFragment(story, new Map(), { unresolved: mode });
      expect(el.querySelector('img, script, a, [onerror]')).toBeNull();
      expect(el.textContent).toBe('<img src=x onerror="alert(1)"> <script>alert(1)</script> x  0  0');
    }
  });

  // A published card and its modal draw a drawn field's Markdown (1.125.93): the same text in a card's row, a
  // meta value and a modal's description is text, in each place, never an element or a link of its own.
  it('a card field, a meta value and a modal description holding <img onerror>, <script>, a javascript: link and the marker characters draw them as text', () => {
    const hostile = '<img src=x onerror="alert(1)"> <script>alert(1)</script> [x](javascript:alert(1))  0 ';
    const short = '<b onclick=x>[x](javascript:1)';
    const ID = 'a1000000-0000-4000-8000-000000000001';
    const entry: PayloadElementEntry = { name: 'Ann', type: 'character', fields: { description: hostile, background: hostile, physicality: short } };
    const elements = { [ID]: entry };
    const card = renderPayloadCard({ id: 'b', kind: 'element-card', elementId: ID, variant: 'full', fields: ['description', 'background', 'physicality'] }, elements);
    openPinModal(entry, elements);
    const modal = document.querySelector<HTMLElement>('.atlas-share-pin-modal')!;
    for (const host of [card, modal]) {
      expect(host.querySelector('img, script, a, b, [onerror], [onclick]')).toBeNull();
      const meta = host.querySelector<HTMLElement>('.atlas-share-card-meta-item')!;
      expect(meta.textContent).toBe('<b onclick=x>x');
      const drawn = [...host.querySelectorAll<HTMLElement>('.atlas-writing-compiled-prose')];
      expect(drawn).toHaveLength(2);
      for (const d of drawn) expect(d.textContent).toBe('<img src=x onerror="alert(1)"> <script>alert(1)</script> x  0 ');
    }
    document.querySelector('.atlas-share-pin-modal-overlay')!.remove();
  });
});
