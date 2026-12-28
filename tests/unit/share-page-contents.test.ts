// @vitest-environment jsdom
/**
 * A long page's table of contents in the preview, by the page viewer's own rule: `src/middle/contents-rule.ts` stands
 * in both repositories byte for byte, and each holds its copy to this hash (the viewer's in `scripts/check-contents.mjs`).
 * Neither can see the other: the release brief compares the two constants before a flight.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { contentsOf } from '../../src/middle/contents-rule';
import { addPageContents } from '../../src/middle/share-page-contents';
import { renderPayloadPage } from '../../src/middle/share-page-render';
import type { PagePayload } from '../../src/core/share-payload';

const RULE_SHA256 = '07fd987206d1decb5e1e68481d1edad5a85f67509587a571587230a7c36a7085';
const say = 'The harbour town of Kesh keeps its lamps lit all through the dry months. '.repeat(9);
const page = (blocks: Record<string, unknown>[]): HTMLElement => addPageContents(renderPayloadPage(
  { schema_version: 1, title: 'Kesh', intent: 'show', theme: {}, elements: {}, blocks: blocks.map((b, i) => ({ id: `b${i}`, ...b })) } as unknown as PagePayload));
const chapters = (names: string[], text = say): Record<string, unknown>[] =>
  names.flatMap(n => [{ kind: 'heading', text: n, level: 1 }, { kind: 'prose', markdown: `${text}\n\n${text}` }]);
const links = (view: HTMLElement): HTMLAnchorElement[] => [...view.querySelectorAll<HTMLAnchorElement>('.atlas-share-contents a')];

describe('the rule', () => {
  it('is the one the page viewer holds (its sha256)', () => {
    const text = readFileSync(resolve(__dirname, '../../src/middle/contents-rule.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text, 'utf8').digest('hex')).toBe(RULE_SHA256);
  });
  it('lists the two outermost levels, and only the outermost where both make more than sixty', () => {
    const few = [2, 3, 4, 2, 3, 2].map((level, i) => ({ text: `H${i}`, level }));
    expect(contentsOf(few, 5000).listed).toEqual([{ at: 0, under: false }, { at: 1, under: true }, { at: 3, under: false }, { at: 4, under: true }, { at: 5, under: false }]);
    const wall = Array.from({ length: 70 }, (_, i) => ({ text: `H${i}`, level: i % 10 ? 3 : 2 }));
    expect(contentsOf(wall, 5000).listed.map(l => l.at)).toEqual([0, 10, 20, 30, 40, 50, 60]);
  });
  it('never thins the list to nothing: under one title a long book keeps its chapters, and a title with a subtitle the level below', () => {
    const book = (top: number[], n: number, level: number) => contentsOf([...top, ...Array<number>(n).fill(level)].map((l, i) => ({ text: `H${i}`, level: l })), 5000).listed.length;
    for (const n of [59, 60, 117]) expect(book([2], n, 3)).toBe(n + 1);
    expect(book([2, 3], 40, 4)).toBe(42);
    expect(book([2, 2, 2], 100, 3)).toBe(103);
    expect(book([2, 2, 2, 2, 2], 117, 3)).toBe(5);
    expect(book([], 117, 2)).toBe(117);
    expect(book([2, 3], 1, 4)).toBe(0);
  });
  it('gives two headings of one name two addresses, and one with no letters an address', () => {
    expect(contentsOf(['Lamps', 'Lamps', '!!!', 'Глава о соли'].map(text => ({ text, level: 2 })), 0).ids).toEqual(['h-lamps', 'h-lamps-2', 'h-part', 'h-глава-о-соли']);
  });
});

describe('the preview', () => {
  it('lists the headings of blocks and of text under the title, each link at its heading', () => {
    const view = page([...chapters(['One', 'Two']), { kind: 'prose', markdown: `# Three\n\n${say}${say}\n\n# <img src=x>\n\n${say}` }]);
    expect(links(view).map(a => a.textContent)).toEqual(['One', 'Two', 'Three', '<img src=x>']);
    expect(view.querySelector('.atlas-share-contents img')).toBeNull();
    for (const a of links(view)) expect(view.querySelector(`[id="${decodeURIComponent(a.hash.slice(1))}"]`)?.textContent).toBe(a.textContent);
    expect(view.querySelector('.atlas-share-page-view-title')?.nextElementSibling?.className).toBe('atlas-share-contents');
  });
  it('has none on a short page, nor with three headings, and the names of icons are no text', () => {
    expect(links(page(chapters(['One', 'Two', 'Three', 'Four'], 'A line.')))).toHaveLength(0);
    expect(links(page(chapters(['One', 'Two', 'Three'])))).toHaveLength(0);
    const cards = { kind: 'prose', markdown: 'x' };
    const view = renderPayloadPage({ schema_version: 1, title: 'K', intent: 'show', theme: {}, elements: {}, blocks: [...chapters(['One', 'Two', 'Three', 'Four'], 'A line.'), cards].map((b, i) => ({ id: `b${i}`, ...b })) } as unknown as PagePayload);
    const icon = document.createElement('span'); icon.className = 'material-symbols-outlined'; icon.textContent = 'x'.repeat(5000);
    view.querySelector('.atlas-share-page-view-block:last-child')!.appendChild(icon);
    expect(links(addPageContents(view))).toHaveLength(0);
  });
  it('a press scrolls to the heading and leaves the address alone, which is a route in the app', () => {
    const view = page(chapters(['One', 'Two', 'Three', 'Four']));
    document.body.replaceChildren(view);
    const seen: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.id); };
    location.hash = '#/w/x/share/y';
    const press = new MouseEvent('click', { bubbles: true, cancelable: true });
    links(view)[2].dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(seen).toEqual(['h-three']);
    expect(document.activeElement?.id).toBe('h-three');
    expect(location.hash).toBe('#/w/x/share/y');
  });
});
