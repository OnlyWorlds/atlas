/**
 * Which words differ between two texts, for a review that shows both. Pure.
 *
 * A few words that differ come back as ranges of each text; two texts that share little come back as
 * null, since a page of marks says nothing. The words both begin and end with are set aside first, and
 * what is left between them is walked for at most `MOST_CHANGES` changes (Myers), so the time grows with
 * the length alone. Past `DIFF_CAP` characters nothing is compared.
 */

/** Characters of one text that are still compared. */
export const DIFF_CAP = 20_000;
/** Words left out and put in, together: past this the two are other texts. */
const MOST_CHANGES = 40;

/** From, to: where a run of words that differ stands in its text. */
export type Run = readonly [from: number, to: number];
export interface WordDiff { mine: Run[]; theirs: Run[] }

interface Word { at: number; end: number; text: string }

function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(/\S+/g)) out.push({ at: m.index, end: m.index + m[0].length, text: m[0] });
  return out;
}

/** The words that differ, as one run where they stand beside each other. */
function runsOf(words: readonly Word[], differs: readonly boolean[]): Run[] {
  const out: Array<[number, number]> = [];
  words.forEach((w, i) => {
    if (!differs[i]) return;
    if (i > 0 && differs[i - 1]) out[out.length - 1][1] = w.end;
    else out.push([w.at, w.end]);
  });
  return out;
}

export function wordDiff(mine: string, theirs: string): WordDiff | null {
  if (mine.length > DIFF_CAP || theirs.length > DIFF_CAP) return null;
  const a = wordsOf(mine);
  const b = wordsOf(theirs);
  if (a.length === 0 || b.length === 0) return null;
  let head = 0;
  while (head < a.length && head < b.length && a[head].text === b[head].text) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail].text === b[b.length - 1 - tail].text) tail++;

  const n = a.length - head - tail;
  const m = b.length - head - tail;
  const inMine = a.map((_, i) => i >= head && i < head + n);
  const inTheirs = b.map((_, i) => i >= head && i < head + m);
  let changes = n + m;
  if (n > 0 && m > 0) {
    // Furthest reach on each diagonal, one row per change, kept to walk back by.
    const rows: Int32Array[] = [];
    const mid = MOST_CHANGES + 1;
    let reach = new Int32Array(2 * mid + 1);
    let done = -1;
    for (let d = 0; d <= MOST_CHANGES && done < 0; d++) {
      rows.push(reach);
      reach = reach.slice();
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && reach[mid + k - 1] < reach[mid + k + 1]) ? reach[mid + k + 1] : reach[mid + k - 1] + 1;
        while (x < n && x - k < m && a[head + x].text === b[head + x - k].text) x++;
        reach[mid + k] = x;
        if (x >= n && x - k >= m) { done = d; break; }
      }
    }
    if (done < 0) return null;
    changes = done;
    let x = n;
    let y = m;
    for (let d = done; d > 0; d--) {
      const was = rows[d];
      const k = x - y;
      const down = k === -d || (k !== d && was[mid + k - 1] < was[mid + k + 1]);
      const from = down ? was[mid + k + 1] : was[mid + k - 1];
      const start = down ? from : from + 1;
      // The words after the change are the same in both.
      for (; x > start; x--, y--) { inMine[head + x - 1] = false; inTheirs[head + y - 1] = false; }
      if (down) y--; else x--;
    }
    for (; x > 0; x--, y--) { inMine[head + x - 1] = false; inTheirs[head + y - 1] = false; }
  }
  const same = (a.length + b.length - changes) / 2;
  if (changes > MOST_CHANGES || same * 2 < Math.min(a.length, b.length)) return null;
  return { mine: runsOf(a, inMine), theirs: runsOf(b, inTheirs) };
}
