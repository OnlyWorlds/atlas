/** The copy a chat is handed says what it is (`withWords`, 1.181.0), and is still the world wherever it is pasted back. */
import { describe, expect, it } from 'vitest';
import { ABOUT_THIS_COPY, EXPORT_FORMAT, withWords } from '../../src/import/export-world';
import { parsePayload } from '../../src/import/parse';

const data = { format: EXPORT_FORMAT, schema_version: '0.34.2', exporter: 'atlas', world: { name: 'Skerrow' }, elements: { character: [{ id: 'c1', name: 'Rose' }] } };

describe('the copy for a chat', () => {
  it('begins with one sentence that names the page for more, and holds no markup or line break', () => {
    const text = JSON.stringify(withWords(data), null, 2);
    expect(text.split('\n')[1]).toBe(`  "about": ${JSON.stringify(ABOUT_THIS_COPY)},`);
    expect(ABOUT_THIS_COPY).toContain('https://www.onlyworlds.com/llms.txt');
    expect(ABOUT_THIS_COPY).not.toMatch(/[<>\n]/);
  });
  it('pasted back, it reads exactly as the copy without it', () => {
    expect(parsePayload(JSON.parse(JSON.stringify(withWords(data))))).toEqual(parsePayload(data));
  });
});
