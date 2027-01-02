/** The copy a chat is handed says what it is (`withWords`, 1.181.0), and is still the world wherever it is pasted back. */
import { describe, expect, it } from 'vitest';
import { EXPORT_FORMAT, withWords } from '../../src/import/export-world';
import { parsePayload } from '../../src/import/parse';

const data = { format: EXPORT_FORMAT, schema_version: '0.34.2', exporter: 'atlas', world: { name: 'Skerrow' }, elements: { character: [{ id: 'c1', name: 'Rose' }] } };
const WHOLE = { part: false, readOnly: false };

describe('the copy for a chat', () => {
  it('begins with what it is and the page for more, with no markup or line break', () => {
    const copy = withWords(data, WHOLE);
    expect(Object.keys(copy)[0]).toBe('about');
    expect(copy.about).toMatch(/^A world copied out of Atlas/);
    expect(copy.about).toContain('https://www.onlyworlds.com/llms.txt');
    expect(copy.about).not.toMatch(/[<>\n]/);
  });
  it('a part says it is one, and a world only read promises no way back', () => {
    expect(withWords(data, { part: true, readOnly: false }).about).toMatch(/^A part of a world .*a link may name an element that exists and is not here\./);
    expect(withWords(data, WHOLE).about).toContain('pastes JSON of this shape back');
    expect(withWords(data, { part: false, readOnly: true }).about).not.toContain('back into Atlas');
  });
  it('pasted back, it reads exactly as the copy without it', () => {
    expect(parsePayload(JSON.parse(JSON.stringify(withWords(data, WHOLE))))).toEqual(parsePayload(data));
  });
});
