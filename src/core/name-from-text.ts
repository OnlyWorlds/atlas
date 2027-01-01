/**
 * The name a story has when nobody gave it one: its first line (Atlas 1.169.0). Pure, and read again at every key,
 * so nothing here walks a long text more than once.
 *
 * The first line that holds a letter or a digit, as somebody reads it: without the marks Markdown puts before a line
 * (`#`, `>`, `-`, a list's first `1.`, a tick) or round the whole of one (`**`, `_`, quotation marks), a link as its
 * label. Front matter at the very top and the line that opens a code fence are no lines of a story. One of
 * more than sixty characters ends at its first sentence, where that is short enough, else at its last whole word, or
 * at the sixtieth character where there is none; a name cut like that says so with "…". One full stop at the end goes. The text itself is the caller's, and never changed.
 *
 * Any text that shows something has a name: one without a letter ("🔥🔥") is called by its first line as it stands.
 * Only a text of nothing but white space has none.
 */
import { markdownLinkSpans, unescapeLinkLabel } from '@onlyworlds/sdk';

/** As many characters as a name taken from a text holds, the "…" of a cut one not counted. */
export const NAME_MOST = 60;
/** How much of one line is read: far past the sixtieth character, whatever marks and links stand before it. */
const READ_MOST = 4096;

const WORD = /[\p{L}\p{N}]/u;
/** Anything that can be seen: no white space, and no character that only steers the ones beside it. */
const SEEN = /[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const LEADING = /^(?:(#{1,6})(?:\s+|$)|>\s*|[-+*](?:\s+|$)|1[.)](?:\s+|$)|\[[ xX]\](?:\s+|$))/;
const AROUND: ReadonlyArray<readonly [string, string]> = [
  ['**', '**'], ['__', '__'], ['*', '*'], ['_', '_'],
  ['"', '"'], ["'", "'"], ['“', '”'], ['„', '“'], ['„', '”'], ['‘', '’'], ['‚', '‘'], ['«', '»'], ['»', '«'], ['‹', '›'], ['「', '」'], ['『', '』'],
];
/** Full stops, and the other marks a sentence ends with. */
const STOPS = '.。．।۔';
const ENDS = `${STOPS}!?…！？؟`;
/** An end of these needs no white space after it: Chinese and Japanese write none. */
const ENDS_ALONE = '。．！？';
const CLOSERS = '"\'”’“»›)]」』*_';
/** What a name that is cut does not end with, before its "…". */
const LOOSE = ' .,;:-–\u2014([{"\'“‘„«‹¡¿/';
/** A full stop after one of these, or after a single letter, ends no sentence. */
const SHORT = new Set(['mr', 'mrs', 'ms', 'mx', 'dr', 'st', 'sr', 'jr', 'prof', 'rev', 'hon', 'fr', 'capt', 'lt', 'col', 'gen', 'sgt', 'cmdr', 'mt', 'ft', 'vs', 'etc']);

/** The start of `s`, never ending in half of a character that takes two. */
const startOf = (s: string, most: number): string => (s.length <= most ? s : s.slice(0, /[\uD800-\uDBFF]/.test(s[most - 1]) ? most - 1 : most));

type Segments = new (locale: undefined, options: { granularity: 'grapheme' }) => { segment(s: string): Iterable<{ segment: string }> };

/** Where each of the first `n` characters ends, as a person counts them: an emoji of five parts and a letter with its accents are one. */
function characterEnds(s: string, n: number): number[] {
  const Segmenter = (Intl as unknown as { Segmenter?: Segments }).Segmenter;
  const ends: number[] = [];
  let at = 0;
  const end = (c: string): boolean => ends.push(at += c.length) < n;
  if (Segmenter) { for (const c of new Segmenter(undefined, { granularity: 'grapheme' }).segment(s)) if (!end(c.segment)) break; }
  else for (const c of s) if (!end(c)) break;
  return ends;
}

/** Each link as its label; a picture's "!" goes with it. */
function linksRead(line: string): string {
  if (!line.includes('](')) return line;
  let out = '';
  let at = 0;
  for (const l of markdownLinkSpans(line)) {
    out += line.slice(at, l.start > at && line[l.start - 1] === '!' ? l.start - 1 : l.start) + unescapeLinkLabel(line.slice(l.labelStart, l.labelEnd));
    at = l.end;
  }
  return out + line.slice(at);
}

/** Do `open` and `close` belong to each other, with neither between them? An apostrophe inside a word is no quotation mark. */
function onePair(inner: string, open: string, close: string): boolean {
  for (const mark of new Set([open, close])) {
    for (let i = inner.indexOf(mark); i !== -1; i = inner.indexOf(mark, i + 1)) {
      if (!((mark === "'" || mark === '’') && WORD.test(inner[i - 1] ?? '') && WORD.test(inner[i + 1] ?? ''))) return false;
    }
  }
  return true;
}

/** Without the marks that stand round the whole of it. */
function bare(s: string): string {
  for (;;) {
    const pair = AROUND.find(([a, b]) => s.length > a.length + b.length && s.startsWith(a) && s.endsWith(b) && onePair(s.slice(a.length, -b.length), a, b));
    if (!pair) return s;
    s = s.slice(pair[0].length, -pair[1].length).trim();
  }
}

/** One line as somebody reads it, on one line of single spaces. */
function lineRead(line: string): string {
  let s = linksRead(line.replace(/\s+/g, ' ').trim());
  let heading = false;
  for (let m = LEADING.exec(s); m; m = LEADING.exec(s)) {
    heading ||= m[1] !== undefined;
    s = s.slice(m[0].length);
  }
  // "## The thaw ##" closes its heading.
  if (heading && s.endsWith('#')) {
    let end = s.length;
    while (s[end - 1] === '#') end--;
    if (s[end - 1] === ' ') s = s.slice(0, end - 1);
  }
  return bare(s);
}

/** Where the first sentence that says something ends, or -1 for none that ends by `limit`. */
function sentenceEnd(s: string, limit: number): number {
  for (let i = 0; i < limit; i++) {
    if (!ENDS.includes(s[i])) continue;
    let end = i + 1;
    while (end < limit && ENDS.includes(s[end])) end++;
    const alone = ENDS_ALONE.includes(s[end - 1]);
    const single = end === i + 1 && s[i] === '.';
    while (end < limit && CLOSERS.includes(s[end])) end++;
    const from = i;
    i = end - 1;
    if (!WORD.test(s.slice(0, end))) continue;
    if (alone) return end;
    if (s[end] !== ' ') continue;
    // "Run!" she said: a small letter goes on with the sentence, and a number after a full stop is most likely its own ("No. 5").
    const next = String.fromCodePoint(s.codePointAt(end + 1) ?? 32);
    if (/\p{Ll}/u.test(next) || (single && /\p{N}/u.test(next))) continue;
    if (single) {
      let start = from;
      while (start > 0 && /\p{L}/u.test(s[start - 1])) start--;
      // "12. March", "1912. It rained": a day of one or two digits, or a number that nothing stands before.
      if (start === from && (/(?:^|\D)\d{1,2}$/.test(s.slice(Math.max(0, from - 3), from)) || !/\p{L}/u.test(s.slice(0, from)))) continue;
      if (from - start === 1 || SHORT.has(s.slice(start, from).toLowerCase())) continue;
    }
    return end;
  }
  return -1;
}

/** At most `NAME_MOST` characters of it. `more`: the line went on past what was read of it. */
function cut(s: string, more: boolean): string {
  const ends = characterEnds(s, NAME_MOST + 1);
  if (ends.length <= NAME_MOST) return more ? `${s}…` : s;
  const limit = ends[NAME_MOST - 1];
  const sentence = sentenceEnd(s, limit);
  if (sentence !== -1) return s.slice(0, sentence);
  // A word that ends right there, with a comma after it, is whole too.
  let end = s[limit + 1] === ' ' && !WORD.test(s[limit]) ? limit : s.lastIndexOf(' ', limit);
  while (end > 0 && LOOSE.includes(s[end - 1])) end--;
  return `${s.slice(0, end > 0 ? end : limit)}…`;
}

/** Without one full stop at its end; the three dots of somebody trailing off stay. */
function unstopped(s: string): string {
  const [last, before] = [s[s.length - 1], s[s.length - 2]];
  return s.length > 1 && STOPS.includes(last) && !`${STOPS}…`.includes(before) ? s.slice(0, -1).trimEnd() : s;
}

/** Past the front matter a text begins with (`---`, a first line `key: value`, and on to the next `---` or `...`), or 0. */
function afterFrontMatter(text: string): number {
  const open = /^\uFEFF?---[ \t]*\r?\n(?=[^\s:#-][^:\n]{0,80}:(?:\s|$))/.exec(text);
  if (!open) return 0;
  const close = /^(?:---|\.\.\.)[ \t]*\r?$/gm;
  close.lastIndex = open[0].length;
  return close.exec(text) ? close.lastIndex : 0;
}

/** "```markdown" opens a fence; a line of code that opens and closes on itself is text. */
const opensFence = (line: string): boolean => line.startsWith('~~~') || (line.startsWith('```') && !line.replace(/^`+/, '').includes('`'));

/** The name `text` gives itself, or '' for a text that shows nothing. */
export function nameFromText(text: string): string {
  const from = afterFrontMatter(text);
  // With nothing under it the front matter is all there is to read.
  return (from > 0 ? nameIn(text.slice(from)) : '') || nameIn(text);
}

function nameIn(text: string): string {
  let seen = '';
  for (let at = 0; at < text.length;) {
    const nl = text.indexOf('\n', at);
    const end = nl === -1 ? text.length : nl;
    const line = text.slice(at, end).trim();
    const start = startOf(line, READ_MOST);
    at = end + 1;
    if (WORD.test(line) && !opensFence(line)) {
      const read = lineRead(start);
      if (WORD.test(read)) return bare(unstopped(bare(cut(read, start !== line))));
    }
    if (!seen && SEEN.test(line)) seen = cut(start.replace(/\s+/g, ' '), start !== line);
  }
  return seen;
}
