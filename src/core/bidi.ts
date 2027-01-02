/**
 * A world's name inside one of Atlas's own sentences. A name written right to left (or one that carries a
 * direction mark) can pull the words and the names beside it into another order: "Mara and Grey Harbour"
 * with a Hebrew name between them reads in the wrong one. `inText` stands it apart.
 * A name that is a sentence ("A keeper watching the causeway.") would end Atlas's own in its middle, or twice at its end.
 */

/** Unicode's own direction controls: left out of a wrapped name, where a closing one would end the wrapper early. */
export const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/** Every block Unicode reads right to left by default, and the direction controls themselves. */
const TURNS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

/**
 * The name as a sentence says it: between U+2068 and U+2069 where anything in it reads right to left or
 * carries a direction control, so nothing outside it turns; as it is otherwise, since a name with neither
 * turns nothing in a left-to-right line. Without one full stop at its end. For a name standing alone (a title, a
 * list row) it is not needed, and the name itself is never changed.
 */
export const inText = (name: string): string => apart(unstopped(name));

/** A name beside others, or alone in a row of words, as it is written: only its direction is kept to itself. */
export function apart(name: string): string {
  return TURNS.test(name) ? `\u2068${name.replace(BIDI_CONTROLS, '')}\u2069` : name;
}

/** Full stops, as the scripts write them. */
const STOPS = '.。．।۔';

/** The name without one full stop at its end. Three dots stay, and so does an initial's: "J.R.", "Simon P.". */
function unstopped(name: string): string {
  const s = name.trimEnd();
  const before = s[s.length - 2];
  if (s.length < 3 || !STOPS.includes(s[s.length - 1]) || `${STOPS}…`.includes(before)) return name;
  // Only after a ".": in Hindi a letter and its vowel is a whole word, and ends a sentence with "।".
  return s.endsWith('.') && /(?:^|[\s.-])\p{L}\p{M}*$/u.test(s.slice(-8, -1)) ? name : s.slice(0, -1).trimEnd() || name;
}
