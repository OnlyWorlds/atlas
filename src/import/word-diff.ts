/**
 * Which words differ between two texts, for a review that shows both. Pure.
 *
 * A few words that differ come back as ranges of each text; two texts that share little come back as
 * null, since a page of marks says nothing. One piece put in or taken out in one place is one change,
 * however long it is. The words both begin and end with are set aside first, and what is left between them
 * is walked for at most `MOST_WALKED` words that differ (Myers), so the time grows with the length alone.
 * Past `DIFF_CAP` characters no words are compared; where two texts part is found in any (`whereTheyPart`).
 */

/** Characters of one text that are still compared. */
export const DIFF_CAP = 20_000;
/** Changes past which the two are other texts. */
const MOST_CHANGES = 40;
/** Words left out and put in, together, that are walked at most. */
const MOST_WALKED = 1000;
/** With more words changed than `MOST_CHANGES`: so many words in a row are the same between two changes, on the whole. */
const SAME_BETWEEN = 4;

/** From, to: where a run of words that differ stands in its text. */
export type Run = readonly [from: number, to: number];
export interface WordDiff { mine: Run[]; theirs: Run[] }

interface Word { at: number; end: number; text: string }

function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(/\S+/g)) out.push({ at: m.index, end: m.index + m[0].length, text: m[0] });
  return out;
}

/**
 * Where two texts begin to say something else, in each of them: at the first letter that differs, white
 * space of any length being the same white space. Null when they say the same. One pass, of any length.
 */
export function whereTheyPart(mine: string, theirs: string): [mine: number, theirs: number] | null {
  const space = (c: number): boolean => c === 32 || (c >= 9 && c <= 13) || c === 160;
  let i = 0;
  let j = 0;
  while (i < mine.length && j < theirs.length) {
    const [a, b] = [mine.charCodeAt(i), theirs.charCodeAt(j)];
    if (space(a) && space(b)) {
      while (i < mine.length && space(mine.charCodeAt(i))) i++;
      while (j < theirs.length && space(theirs.charCodeAt(j))) j++;
    } else if (a !== b) return [i, j];
    else { i++; j++; }
  }
  return i < mine.length || j < theirs.length ? [i, j] : null;
}

/** How many words the two have in common at most, wherever they stand. */
function inBoth(a: readonly Word[], b: readonly Word[]): number {
  const had = new Map<string, number>();
  for (const w of a) had.set(w.text, (had.get(w.text) ?? 0) + 1);
  let n = 0;
  for (const w of b) { const left = had.get(w.text) ?? 0; if (left > 0) { n++; had.set(w.text, left - 1); } }
  return n;
}

/** The places where they differ, and the changes in them: a word for another is two, what is over is one piece. */
function placesOf(inMine: readonly boolean[], inTheirs: readonly boolean[]): { places: number; changes: number } {
  let [i, j, places, changes] = [0, 0, 0, 0];
  while (i < inMine.length || j < inTheirs.length) {
    let [out, put] = [0, 0];
    while (inMine[i]) { i++; out++; }
    while (inTheirs[j]) { j++; put++; }
    if (out + put > 0) { places++; changes += 2 * Math.min(out, put) + (out === put ? 0 : 1); }
    i++; j++;
  }
  return { places, changes };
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
  const shorter = Math.min(a.length, b.length);
  let words = n + m;
  if (n > 0 && m > 0) {
    const shared = inBoth(a.slice(head, head + n), b.slice(head, head + m));
    if ((head + tail + shared) * 2 < shorter || words - 2 * shared > MOST_WALKED) return null;
    // Furthest reach on each diagonal, one row per change, kept to walk back by.
    const rows: Int32Array[] = [];
    const mid = MOST_WALKED + 1;
    let reach = new Int32Array(2 * mid + 1);
    let done = -1;
    for (let d = 0; d <= MOST_WALKED && done < 0; d++) {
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
    words = done;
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
  const same = (a.length + b.length - words) / 2;
  if (same * 2 < shorter) return null;
  if (words > MOST_CHANGES) {
    const { places, changes } = placesOf(inMine, inTheirs);
    if (changes > MOST_CHANGES || same < SAME_BETWEEN * places) return null;
  }
  return { mine: runsOf(a, inMine), theirs: runsOf(b, inTheirs) };
}
