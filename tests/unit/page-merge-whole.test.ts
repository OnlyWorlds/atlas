/** A whole page two people changed (`mergeWhole`), and whether a text sent with no answer is there (`sentLanded`). */
import { describe, it, expect } from 'vitest';
import { mergeWhole, sentLanded } from '../../src/core/page-merge';
import { aPage, dice, edited, wordsOf } from '../fixtures/page-dice';

const page = (...paragraphs: string[]): string => paragraphs.join('\n\n');
const [A, B, C] = ['The inn stands.', 'The road is wet.', 'The door is shut.'];

describe('mergeWhole', () => {
  it('keeps what they put before the first paragraph and after the last, a card too', () => {
    expect(mergeWhole(page(A, B), page('First.', A, B, '[ Ireena · element card ]', 'Last.'), page(A, `${B} Mine.`)))
      .toEqual({ text: page('First.', A, `${B} Mine.`, '[ Ireena · element card ]', 'Last.'), both: false });
  });
  it('a page that was empty has both, theirs first', () => {
    expect(mergeWhole('', 'Theirs.', 'Mine.')).toEqual({ text: page('Theirs.', 'Mine.'), both: false });
  });
  it('a paragraph both changed is there twice, theirs first, and it says so', () => {
    expect(mergeWhole(page(A, B), page(`${A} Theirs.`, B), page(`${A} Mine.`, B))).toEqual({ text: page(`${A} Theirs.`, `${A} Mine.`, B), both: true });
  });
  it('they wrote it all anew: theirs, and what I changed', () => {
    expect(mergeWhole(page(A, B), page('Zq xx.', 'Yw vv.'), page(`${A} Mine.`, B)).text).toContain('Zq xx.');
  });

  it('dice: no word is lost, a text met again changes nothing, and one side alone is that side', () => {
    for (let seed = 1; seed <= 1500; seed++) {
      const d = dice(seed);
      const was = aPage('b', d);
      const [theirs, mine] = [edited(was, 't', d), edited(was, 'm', d)];
      const { text, both } = mergeWhole(was, theirs, mine);
      const out = wordsOf(text);
      const gone = [...wordsOf(was)].filter(w => !wordsOf(theirs).has(w) || !wordsOf(mine).has(w));
      const missing = [...wordsOf(theirs), ...wordsOf(mine)].filter(w => !out.has(w) && !gone.includes(w));
      expect(missing, `seed ${seed}`).toEqual([]);
      const all = text.match(/\b[a-z][0-9a-z]{5,}q\b/g) ?? [];
      if (all.length !== out.size) expect(both, `seed ${seed}`).toBe(true);
      expect(mergeWhole(theirs, theirs, text).text, `seed ${seed}`).toBe(text);
      expect(mergeWhole(was, was, mine).text, `seed ${seed}`).toBe(mine);
      expect(mergeWhole(was, theirs, was).text.trim(), `seed ${seed}`).toBe(theirs.trim());
    }
  });

  it('a page of 500 paragraphs is laid together in under 50 ms', () => {
    const was = Array.from({ length: 500 }, (_, i) => `Paragraph ${i} of the long page, with a few words in it to compare.`);
    const theirs = was.map((p, i) => (i % 7 === 0 ? `${p} Theirs.` : p));
    const mine = was.map((p, i) => (i % 5 === 0 ? `${p} Mine.` : p));
    let best = Infinity;
    for (let i = 0; i < 5; i++) { const at = performance.now(); mergeWhole(page(...was), page(...theirs), page(...mine)); best = Math.min(best, performance.now() - at); }
    expect(best).toBeLessThan(50);
  });
});

describe('sentLanded', () => {
  const sent = page(`${A} Mine.`, B, 'New here.');
  it('is there whole, or with what somebody wrote since', () => {
    expect(sentLanded(page(A, B), sent, sent)).toBe('yes');
    expect(sentLanded(page(A, B), sent, page(`${A} Mine.`, `${B} Theirs.`, 'New here.', 'More.'))).toBe('yes');
  });
  it('is there where it only took something out, or only moved it', () => {
    expect(sentLanded(page(A, B, C), page(A, B), page(A, B))).toBe('yes');
    expect(sentLanded(page(A, B, C), page(C, A, B), page(C, A, B))).toBe('yes');
    expect(sentLanded(page(A, A, B), page(A, B), page(A, B))).toBe('yes');
  });
  it('is not there where nothing of it is, and nothing it took out is missing', () => {
    expect(sentLanded(page(A, B), sent, page(A, `${B} Theirs.`))).toBe('no');
    expect(sentLanded(page(A, B), page(B), page(A, B, 'Theirs.'))).toBe('no');
    expect(sentLanded(page(A, B, C), page(C, A, B), page(A, B, C, 'Theirs.'))).toBe('no');
  });
  it('cannot be told where somebody went on in it, or did what it did', () => {
    for (const [was, went, now] of [
      [page(A, B), sent, page(`${A} Mine. Theirs.`, B)],
      [page(A, B), page(A, 'New here.'), page(A, B, 'New here.')],
      [page(A, B), page(`${A} And mine too.`, `${B} Mine.`), page(`${A} And mine too.`, `${B} Mine. Theirs.`)],
      // Taken out, and somebody wrote on elsewhere.
      [page(A, B, C), page(A, B), page(A, B, 'Theirs.')],
      [page(A, A, B), page(A, B), page(A, B, 'Theirs.')],
      // Moved, and somebody wrote on.
      [page(A, B, C), page(C, A, B), page(C, A, B, 'Theirs.')],
      // One small word mended, and one added.
      ['Teh inn has 3 rooms.', 'The inn has 3 rooms.', 'The inn has 3 rooms. And a bar.'],
      ['The inn', 'The inn, 4 up', 'The old inn, 4 up'],
    ]) expect(sentLanded(was, went, now), went).toBe('unsure');
  });
});
