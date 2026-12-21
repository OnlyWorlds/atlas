/**
 * The element an open link names, shown while its world comes down
 * (`src/ui/early-element.ts` on the loading overlay): its own text only, drawn
 * as text from a stranger, its links as their labels, and a line that says the
 * rest is not here; it takes the focus and gives it back.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EARLY_TEXT_MAX, earlyElementCard, earlyElementRestLine, earlyTextFields, handOnFromEarlyElement } from '../../src/ui/early-element';
import { showLoadingOverlay } from '../../src/ui/loading-overlay';
import type { Element } from '../../src/core/types';

const EL = '69d67eae-6d2e-45b0-96f5-bed416fc4254';
const noai = (extra: Record<string, unknown> = {}): Element => ({
  id: EL, type: 'location', name: 'Noai', supertype: 'Settlement', subtype: 'Stronghold',
  description: 'A gated hilltop on the road to [Leona](ow://location/01a13c6f-8806-7cb5-b60e-b2e8c5787b33).', defensibility: 'A **dressed** gate.', customs: '  ',
  image_url: 'https://example.com/a.png', elevation: 203, primary_power: '50b4e7cb-9e57-4f8f-9cd3-2d21e4d99ce1', x_note: 'kept out', ...extra,
} as unknown as Element);

// jsdom has no CSS.escape (the id is a UUID). For the whole file: the focus is watched for a second after its test.
vi.stubGlobal('CSS', { escape: (v: string) => v });
afterEach(() => { document.body.innerHTML = ''; });

describe('the element shown early', () => {
  it('holds its name, kind and filled texts, no link it could not follow, and says the rest is coming', () => {
    const card = earlyElementCard(noai(), 'Sikelia', null);
    expect(card.querySelector('h2')!.textContent).toBe('Noai');
    expect(card.querySelector('.atlas-early-element-kind')!.textContent).toBe('Location · Settlement · Stronghold');
    expect(earlyTextFields(noai()).map(f => f.name)).toEqual(['description', 'defensibility']);
    expect([...card.querySelectorAll('h3')].map(h => h.textContent)).toEqual(['Defensibility']);
    expect(card.querySelector('[data-field="defensibility"] strong')!.textContent).toBe('dressed');
    expect(card.querySelector('[data-field="description"]')!.textContent).toBe('A gated hilltop on the road to Leona.');
    expect(card.querySelectorAll('a').length).toBe(0);
    expect(card.textContent).not.toContain('50b4e7cb');
    expect(card.textContent).not.toContain('kept out');
    expect(card.lastElementChild!.textContent).toBe(earlyElementRestLine('Sikelia'));
  });

  it('a stranger\'s text stays text, and a field of the wrong shape is left out', () => {
    const card = earlyElementCard(noai({ name: '<img src=x onerror=alert(1)>', supertype: 7, subtype: null, description: '<script>alert(1)</script> [x](javascript:alert(1))', defensibility: { a: 1 } }), '<b>W</b>', null);
    expect(card.querySelector('img, script, b, a[href^="javascript"]')).toBeNull();
    expect(card.querySelector('h2')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(card.querySelector('.atlas-early-element-kind')!.textContent).toBe('Location');
    expect(card.querySelector('[data-field="defensibility"]')).toBeNull();
  });

  it('prints the world\'s own word for a type', () => {
    const card = earlyElementCard(noai(), 'Sikelia', { x_names: { version: 1, types: { location: { one: 'Place' } } } });
    expect(card.querySelector('.atlas-early-element-kind')!.textContent).toMatch(/^Place · /);
  });

  it('takes the focus from under the overlay and gives it back at the close', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    const overlay = showLoadingOverlay('Downloading Sikelia');
    const card = earlyElementCard(noai(), 'Sikelia', null);
    overlay.showBelow(card);
    expect(document.activeElement).toBe(card);
    expect(document.querySelector('.atlas-loading-panel')!.contains(card)).toBe(true);
    overlay.close();
    expect(document.activeElement).toBe(button);
  });

  it('the focus goes on from the card to the element\'s name, never from a place the person went to', async () => {
    const drawn = () => new Promise(r => setTimeout(r, 60));
    document.body.innerHTML = `<input id="search"><div class="atlas-middle"><div><h1 data-role="element-name">Noai</h1><div class="atlas-middle-body" data-element-id="${EL}"></div></div></div>`;
    const search = document.querySelector<HTMLInputElement>('#search')!;
    const card = earlyElementCard(noai(), 'Sikelia', null);
    document.body.append(card);
    search.focus();
    handOnFromEarlyElement(EL);
    await drawn();
    expect(document.activeElement).toBe(search);
    card.focus();
    handOnFromEarlyElement(EL);
    await drawn();
    expect(document.activeElement).toBe(document.querySelector('[data-role="element-name"]'));
  });

  it('nothing is shown on an overlay already closed', () => {
    const overlay = showLoadingOverlay('Downloading Sikelia');
    overlay.close();
    overlay.showBelow(earlyElementCard(noai(), 'Sikelia', null));
    expect(document.querySelector('[data-role="early-element"]')).toBeNull();
  });

  it('an unnamed element takes its world\'s word, its icon is not read out, and a very long text is cut', () => {
    const card = earlyElementCard(noai({ name: ' ', supertype: null, defensibility: 'a '.repeat(EARLY_TEXT_MAX) }), 'Sikelia', { x_names: { version: 1, types: { location: { one: 'Place' } } } });
    expect(card.querySelector('h2')!.textContent).toBe('The unnamed Place');
    expect(card.querySelector('.material-symbols-outlined')!.getAttribute('aria-hidden')).toBe('true');
    const drawn = card.querySelector('[data-field="defensibility"]')!.textContent!;
    expect(drawn.endsWith('…')).toBe(true);
    expect(drawn.length).toBeLessThanOrEqual(EARLY_TEXT_MAX + 1);
  });
});
