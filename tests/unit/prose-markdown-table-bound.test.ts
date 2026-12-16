/**
 * A table's padding is bounded (the SDK's `markdownToHtml`, 4.259.1, MAX_PADDED_CELLS): the cells
 * short rows are padded with, across every table of one text, stop at 65,536 (markdown-it's
 * bound, there per table). A short row that would pass it ends its table and the lines from it
 * on are read as text, so a header of many cells over many short rows cannot draw output that
 * grows as rows times columns and hang the page of whoever opens the element. Atlas draws every
 * story and text field by the package since 1.125.92 (its own `src/core/prose-markdown.ts` is
 * gone), so these rows read the package, the six cases Atlas 1.125.91 held its own copy to, and
 * a seventh reads a story through Atlas's wrapper.
 */
import { describe, expect, it } from 'vitest';
import { markdownToHtml } from '@onlyworlds/sdk';
import { renderProseFragment } from '../../src/middle/writing-compiled';

const BOUND = 65536;
const header = (cols: number): string => '|a'.repeat(cols) + '\n' + '|-'.repeat(cols) + '\n';
const rowsIn = (html: string): number => (html.match(/<tr>/g) ?? []).length;
const tablesIn = (html: string): number => (html.match(/<table>/g) ?? []).length;

describe("a table's padding is bounded across the whole text", () => {
  it('a wide header over many one-pipe rows draws bounded output, in its size and its time', () => {
    for (const [cols, rows] of [[200, 1000], [200, 4000], [1000, 10000]]) {
      const text = header(cols) + '|\n'.repeat(rows);
      const t0 = performance.now();
      const html = markdownToHtml(text);
      const ms = performance.now() - t0;
      expect(html.length, `${cols} x ${rows}`).toBeLessThan(1_000_000);
      expect(ms, `${cols} x ${rows}`).toBeLessThan(5000);
      expect(tablesIn(html)).toBe(1);
    }
  });

  it('padding to exactly the bound keeps every row; one more padded row ends the table', () => {
    // 257 columns over rows of one cell: each row is padded with 256 cells, so 256 rows pad exactly 65,536.
    expect(rowsIn(markdownToHtml(header(257) + '|x\n'.repeat(256)))).toBe(1 + 256);
    const html = markdownToHtml(header(257) + '|x\n'.repeat(256) + '|past\n');
    expect(rowsIn(html)).toBe(1 + 256);
    expect(html).toContain('past');
  });

  it('a row the bound stops, and the lines after it, are kept as text', () => {
    const html = markdownToHtml(header(257) + '|x\n'.repeat(256) + '|first cut\n|second cut\n');
    expect(html).toMatch(/<\/table><\/div><p>\|first cut\s\|second cut<\/p>$/);
  });

  it('the bound is shared by every table of a text', () => {
    // Two tables each padded with 40,000 cells: the first is whole, the second ends where the total would pass.
    const one = header(401) + '|x\n'.repeat(100);
    const html = markdownToHtml(one + '\n' + one);
    expect(tablesIn(html)).toBe(2);
    expect(rowsIn(html)).toBe((1 + 100) + (1 + Math.floor((BOUND - 40000) / 400)));
  });

  it('a full row costs nothing, so a whole table still draws after the bound is spent', () => {
    const html = markdownToHtml(header(257) + '|x\n'.repeat(256) + '\n' + '|a|b\n|-|-\n|c|d\n|e|f\n');
    expect(tablesIn(html)).toBe(2);
    expect(html.endsWith('<tbody><tr><td>c</td><td>d</td></tr><tr><td>e</td><td>f</td></tr></tbody></table></div>')).toBe(true);
  });

  it('a row wider than the header earns no padding back', () => {
    const wide = header(257) + '|w'.repeat(100000) + '\n' + '|x\n'.repeat(300);
    expect(rowsIn(markdownToHtml(wide))).toBe(1 + 1 + 256);
  });

  it('a story drawn by Atlas (the compiled view, the knowledge room, the share preview) holds the bound', () => {
    const drawn = renderProseFragment(header(200) + '|\n'.repeat(4000), new Map());
    expect(drawn.innerHTML.length).toBeLessThan(1_000_000);
    expect(drawn.querySelectorAll('table')).toHaveLength(1);
    expect(drawn.querySelectorAll('tr').length).toBe(1 + Math.floor(BOUND / 199));
  });
});
