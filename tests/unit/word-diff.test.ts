/**
 * The words that differ between two texts, for the review that shows both: a few words stand out, two
 * texts that share little are left unmarked, and a long text costs no more than a moment.
 */
import { describe, expect, it } from 'vitest';
import { DIFF_CAP, wordDiff } from '../../src/import/word-diff';

const cut = (text: string, runs: ReadonlyArray<readonly [number, number]>): string[] => runs.map(([a, b]) => text.slice(a, b));
const said = (a: string, b: string) => { const d = wordDiff(a, b); return d && [cut(a, d.mine), cut(b, d.theirs)]; };

describe('the words that differ', () => {
  it('a few of them stand out in both', () => {
    expect(said('She does not know who mends the nets at the mill.', 'She knows who mends the nets at the mill.')).toEqual([['does not know'], ['knows']]);
    expect(said('The loom runs all night in Tarn.', 'The loom runs all day in Tarn, still.')).toEqual([['night', 'Tarn.'], ['day', 'Tarn, still.']]);
    expect(said('He waits by the road.', 'He waits by the road. Joss came at noon.')).toEqual([[], ['Joss came at noon.']]);
  });

  it('without the marked words the two are the same, and no fewer could be marked: 3,000 made by chance', () => {
    let seed = 7;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor((seed / 0x7fffffff) * n); };
    const text = (): string[] => Array.from({ length: 1 + rnd(14) }, () => 'abcd'[rnd(4)]);
    const longestShared = (a: string[], b: string[]): number => {
      let row = new Array<number>(b.length + 1).fill(0);
      for (const w of a) { const next = [0]; b.forEach((v, j) => next.push(v === w ? row[j] + 1 : Math.max(row[j + 1], next[j]))); row = next; }
      return row[b.length];
    };
    const kept = (t: string, runs: ReadonlyArray<readonly [number, number]>): string[] => { let out = t; for (const [a, b] of [...runs].reverse()) out = out.slice(0, a) + out.slice(b); return out.split(' ').filter(Boolean); };
    let marked = 0;
    for (let i = 0; i < 3000; i++) {
      const [a, b] = [text(), text()];
      const d = wordDiff(a.join(' '), b.join(' '));
      const shared = longestShared(a, b);
      if (!d) { expect(shared * 2, `${a} / ${b}`).toBeLessThan(Math.min(a.length, b.length)); continue; }
      marked++;
      expect(kept(a.join(' '), d.mine)).toEqual(kept(b.join(' '), d.theirs));
      expect(kept(a.join(' '), d.mine)).toHaveLength(shared);
    }
    expect(marked).toBeGreaterThan(1000);
  });

  it('one piece added or taken out is one change, however long; so is a piece beside a changed word', () => {
    const text = Array.from({ length: 90 }, (_, k) => `w${k}`).join(' ');
    const piece = Array.from({ length: 300 }, (_, k) => `n${k}`).join(' ');
    expect(said(text, `${text} ${piece}`)).toEqual([[], [piece]]);
    expect(said(`${piece} ${text}`, text)).toEqual([[piece], []]);
    expect(said(text, text.replace('w3 ', 'x3 ').replace('w50', `w50 ${piece}`).replace('w89', `w89. ${piece}`))).toEqual([['w3', 'w89'], ['x3', piece, `w89. ${piece}`]]);
  });

  it('a short text whose small words are strewn through a long one is another text', () => {
    const long = Array.from({ length: 200 }, (_, k) => (k % 20 === 0 ? 'the' : k % 20 === 9 ? 'and' : `n${k}`)).join(' ');
    expect(said('the sea and the shore and the sky', long)).toBeNull();
  });

  it('texts that share little are not marked', () => {
    expect(said('Miller', 'Baker')).toBeNull();
    expect(said('A quiet village by the lake.', 'Water stands in every house since the dam broke.')).toBeNull();
    expect(said('', 'x')).toBeNull();
  });

  it('the same words with other spaces: nothing to mark', () => {
    expect(said('a  b\nc', 'a b c')).toEqual([[], []]);
  });

  it('a million characters, in words or in one, cost no more than a moment, and nothing is marked past the cap', () => {
    const words = 'the loom runs all night '.repeat(42_000);
    const one = 'a'.repeat(1_000_000);
    const edge = 'ab '.repeat(DIFF_CAP / 3);
    const other = 'ba cd '.repeat(DIFF_CAP / 6);
    const t0 = performance.now();
    expect(wordDiff(words, `${words}x`)).toBeNull();
    expect(wordDiff(one, `${one}b`)).toBeNull();
    // As long as is still compared, and nothing in it the same.
    expect(wordDiff(edge, other)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(250);
  });
});
