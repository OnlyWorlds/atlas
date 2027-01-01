/** The sentence somebody is first named in (`src/core/first-sentence.ts`, 1.172.0). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { firstSentence, SENTENCE_MAX, type NamedBlock } from '../../src/core/first-sentence';

/** A block whose names are every "Oda" in it, pressed at the `n`th of them if asked. */
const b = (text: string, n?: number): NamedBlock => {
  const names = [...text.matchAll(/Oda/g)].map(m => ({ start: m.index, end: m.index + 3 }));
  return { text, names, ...(n === undefined ? {} : { pressedAt: names[n].start }) };
};
afterEach(() => vi.unstubAllGlobals());

for (const way of ['the browser\'s own reading', 'the plain one']) describe(way, () => {
  const plain = () => { if (way === 'the plain one') vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined }); };
  it('is the first that names them, in the writer\'s words, whichever block it is in', () => {
    plain();
    expect(firstSentence([b('Fog came. It stayed.'), b('Nobody spoke. "Is Oda here?" Bram asked. Oda was not.')])).toBe('"Is Oda here?"');
    expect(firstSentence([b('Oda rows')])).toBe('Oda rows');
    expect(firstSentence([b('One.\nOda sang\nTwo.')])).toBe('Oda sang');
  });
  it('is nothing where it is the pressed one, and nothing where nobody is named', () => {
    plain();
    expect(firstSentence([b('Fog came. Oda rows, and Oda sings.', 1)])).toBeNull();
    expect(firstSentence([b('Oda rows. Then Oda sings.', 1)])).toBe('Oda rows.');
    expect(firstSentence([b('Oda rows.'), b('Oda sings.', 0)])).toBe('Oda rows.');
    expect(firstSentence([b('Fog came.')])).toBeNull();
    expect(firstSentence([])).toBeNull();
  });
  it('is cut to 220 characters with the name inside it, wherever it stands', () => {
    plain();
    const filler = 'and the water rose over the stones and ';
    for (const [before, after] of [[0, 12], [3, 9], [6, 6], [12, 0], [5, 1], [1, 5]]) {
      const said = firstSentence([b(`Then ${filler.repeat(before)}Oda ${filler.repeat(after)}.`)])!;
      expect(said.length, `${before} ${after}`).toBeLessThanOrEqual(SENTENCE_MAX);
      expect(said.length, `${before} ${after}`).toBeGreaterThan(SENTENCE_MAX - 70);
      expect(said, `${before} ${after}`).toContain('Oda');
      expect([said.startsWith('…'), said.endsWith('…')], `${before} ${after}`).toEqual([before > 5, after > 5 || (before < 6 && before + after > 5)]);
    }
  });
});
it('never cuts a character of two in half', () => {
  for (let n = 0; n < 5; n++) {
    const said = firstSentence([b(`${'x'.repeat(n)}${'\u{1F30A}'.repeat(200)}Oda${'\u{1F30A}'.repeat(200)}`)])!;
    expect(said).toContain('Oda');
    expect(() => encodeURIComponent(said)).not.toThrow();
    expect(said.length).toBeLessThanOrEqual(SENTENCE_MAX);
  }
});
