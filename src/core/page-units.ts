/**
 * What two people write in, of a text (`page-merge.ts`): its paragraphs, and in a list its points, each with whatever is
 * indented under it. Pure, a fixed number of passes over the lines.
 *
 * Code between fences, an HTML comment, `<pre>` and `<script>` are one from their first line to their last, whatever stands in them; they, a
 * quote, a heading and a rule are each one of their own, with an empty line beside them or none. A fence or a comment
 * that is never closed is read as any other line.
 *
 * A point says the same whatever its number and sign are ("2. rope" and "3) rope", "* rope" and "- rope"), and however
 * far what is under it is indented with them. Where a list's numbers say something themselves (years), a point's own is
 * part of what it says: only several texts together tell that (`numbersSaid` in `page-merge.ts`).
 */
import { withLf, type Paragraph } from './page-text';

export interface TextUnit extends Paragraph {
  /** The kind of list it is a point of, bullets or numbers; '' for a paragraph. */
  list: '' | '-' | '1.';
  /** A point's mark as it is written, how far in it stands, and its number. */
  mark: string;
  margin: number;
  number: number;
  /** It begins right under a paragraph's last line too; nothing goes on in it on the line after its last. */
  opens: boolean;
  ends: boolean;
  /** Its number says something itself: the mark it counts as, which is in `says`. */
  own?: string;
}

const MARK = /^( {0,3})([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
/** Code's first line, and its last. */
const FENCE = /^ {0,3}(?:(`{3,})[^`]*$|(~{3,}))/;
const SHUT = /^ {0,3}(`{3,}|~{3,})$/;
const COMMENT = /^ {0,3}<!--/;
/** What stands in these has empty lines of its own too; it ends with their closing tag. */
const RAW = /^ {0,3}<(pre|script|style|textarea)(?=[\s>]|$)/i;
/** A line that begins a block of its own, wherever it stands. */
const OTHER = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|<!--|`{3,}[^`]*$|~{3,})/;
const isRule = (line: string): boolean => '-*_'.includes(line[line.length - 1]) && /^ {0,3}[-*_]/.test(line) && /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.replace(/[ \t]/g, ''));
/** A quote's line that no paragraph goes on after: code's first or last, a heading. */
const QUOTE_ENDS = /^ {0,3}>[ \t>]*(?:`{3}|~{3}|#)/;
/** The line under a paragraph's that makes it a heading. */
const UNDERLINE = /^ {0,3}(?:-+|=+)$/;
/** A table's second line: with it, every line under it is a row, and no line underlines it. */
const isTable = (first: string, second: string): boolean => first.includes('|') && /^[ \t:|-]+$/.test(second) && second.includes('-') && second.includes('|');

/** How far in a line begins, a tab reaching to the next fourth. */
function indentOf(line: string): number {
  let far = 0;
  for (let i = 0; line[i] === ' ' || line[i] === '\t'; i++) far += line[i] === ' ' ? 1 : 4 - far % 4;
  return far;
}
/** A line `by` less far in, or as much less as it is in at all. */
function outBy(line: string, by: number): string {
  let [far, i] = [0, 0];
  for (; far < by && (line[i] === ' ' || line[i] === '\t'); i++) far += line[i] === ' ' ? 1 : 4 - far % 4;
  return ' '.repeat(Math.max(0, far - by)) + line.slice(i);
}

/** The units of a text whose line ends are LF. */
export function unitsOf(text: string): TextUnit[] {
  const out: TextUnit[] = [];
  let unit: TextUnit | null = null;
  let lines: string[] = [];
  let [margin, under, empty] = [0, 0, 0];
  /** How far in the open point's words begin, and its last line as it stands from there. */
  let [words, last] = [0, ''];
  let table = false;
  const close = (): void => {
    if (!unit) return;
    // As far out as what is under a point goes together: under "9." the editor writes it a letter less far in than under "10.".
    const least = unit.list ? lines.reduce((far, line, i) => (i > 0 && line ? Math.min(far, indentOf(line)) : far), Infinity) : 0;
    unit.says = (least > 0 && least < Infinity ? lines.map((line, i) => (i > 0 ? outBy(line, least) : line)) : lines).join('\n');
    out.push(unit);
    unit = null;
  };
  const begin = (from: number, line: string, mark: RegExpExecArray | null, opens = false, ends = false): void => {
    close();
    const sign = mark?.[2] ?? '';
    const numbered = /^\d/.test(sign);
    margin = mark ? mark[1].length : 0;
    unit = { from, to: from + line.length, says: '', list: !sign ? '' : numbered ? '1.' : '-', mark: sign, margin, number: numbered ? parseInt(sign, 10) : 0, opens, ends };
    under = mark ? margin + sign.length + 1 : 0;
    lines = [mark ? `${unit.list} ${line.slice(mark[0].length)}`.trimEnd() : line];
    empty = 0;
    table = false;
    if (mark) {
      last = line.slice(mark[0].length);
      const far = mark[0].length - margin - sign.length;
      words = far > 4 || !last ? under : mark[0].length;
    }
  };
  /** Whether a line with no indent goes on in the open point, right after its last: as the editor's reader has it, not after code, a heading or a rule, nor after a line four in. */
  const goesOnInPoint = (): boolean => empty === 0 && indentOf(last) < 4 && !(/^ *(?:`{3}|~{3}|#)/.test(last) && indentOf(last) < Math.min(4, words)) && !isRule(last);
  const add = (at: number, line: string): void => {
    for (; empty > 0; empty--) lines.push('');
    table ||= !unit!.list && isTable(lines[lines.length - 1], line);
    lines.push(line);
    if (unit!.list) last = outBy(line, words);
    unit!.to = at + line.length;
  };
  const shuts = shutsIn(text);
  for (let at = 0; at <= text.length;) {
    const nl = text.indexOf('\n', at);
    const end = nl < 0 ? text.length : nl;
    const line = text.slice(at, end).trimEnd();
    const open = unit as TextUnit | null;
    const from = at;
    at = end + 1;
    if (!line) {
      if (open?.list) empty++; else close();
      continue;
    }
    if (open?.list && indentOf(line) > margin + 1) { add(from, line); continue; }
    // What a line begins with says whether it can be any of these; most begin with a letter.
    const sign = line.trimStart()[0];
    const special = '-*+_0123456789`~<>#='.includes(sign);
    // Code and a comment go to their last line.
    const shut = sign === '`' || sign === '~' ? shuts.fence(line, end) : sign === '<' ? (COMMENT.test(line) ? shuts.comment(text.indexOf('<!--', from)) : shuts.raw(RAW.exec(line)?.[1].toLowerCase(), from)) : -1;
    if (shut >= 0) {
      begin(from, line, null, true, true);
      while (at <= shut) {
        const stop = text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at);
        add(at, text.slice(at, stop).trimEnd());
        at = stop + 1;
      }
      continue;
    }
    const rule = special && isRule(line);
    const mark = !special || rule ? null : MARK.exec(line);
    /** The last line is of a paragraph this one may go on in. */
    const quoted = !!open && !open.list && lines[0].trimStart()[0] === '>';
    const goesOn = open !== null && !open.ends && (open.list ? goesOnInPoint() : !(quoted && sign !== '>' && QUOTE_ENDS.test(lines[lines.length - 1])));
    // A number other than one, or a mark alone, begins no list under a line of a paragraph.
    const opens = !!mark && mark[0].length < line.length && /^1?\D$/.test(mark[2]);
    if (mark && (!goesOn || open!.list || opens)) begin(from, line, mark, opens);
    else if (goesOn && special && !open!.list && !quoted && UNDERLINE.test(line) && !table) { add(from, line); open!.ends = true; }
    else if (rule) begin(from, line, null, sign !== '-', true);
    else if (goesOn && !(special && OTHER.test(line) && !(quoted && sign === '>'))) add(from, line);
    else begin(from, line, null, special && OTHER.test(line), sign === '#' && OTHER.test(line));
  }
  close();
  return out;
}

/** Where code and comments end, looked for once in all: past the last sign of an end nothing is searched. */
function shutsIn(text: string): { fence: (line: string, end: number) => number; comment: (from: number) => number; raw: (tag: string | undefined, from: number) => number } {
  /** The lines that can be code's last, by their sign: where each ends, and the longest from there on. */
  let found: Record<string, { ends: number[]; long: number[]; most: number[] }> | null = null;
  /** The next end of a comment; -1: there is none any more. */
  let comment = 0;
  /** The same of each tag. */
  const raw = new Map<string, number>();
  const endOfLine = (at: number): number => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end; };
  return {
    fence: (line, end) => {
      const first = FENCE.exec(line);
      if (!first) return -1;
      if (!found) {
        found = { '`': { ends: [], long: [], most: [] }, '~': { ends: [], long: [], most: [] } };
        for (let at = 0; at <= text.length;) {
          const nl = text.indexOf('\n', at);
          const stop = nl < 0 ? text.length : nl;
          const shut = SHUT.exec(text.slice(at, stop).trimEnd())?.[1];
          if (shut) { found[shut[0]].ends.push(stop); found[shut[0]].long.push(shut.length); }
          at = stop + 1;
        }
        for (const { long, most } of Object.values(found)) for (let k = long.length - 1; k >= 0; k--) most[k] = Math.max(long[k], most[k + 1] ?? 0);
      }
      const sign = first[1] ?? first[2];
      const { ends, long, most } = found[sign[0]];
      let [lo, hi] = [0, ends.length];
      while (lo < hi) { const mid = (lo + hi) >> 1; if (ends[mid] <= end) lo = mid + 1; else hi = mid; }
      if ((most[lo] ?? 0) < sign.length) return -1;
      while (long[lo] < sign.length) lo++;
      return ends[lo];
    },
    comment: from => {
      // "<!-->" is one whole.
      if (comment >= 0 && comment < from + 2) comment = text.indexOf('-->', from + 2);
      if (comment < 0) return -1;
      return endOfLine(comment);
    },
    raw: (tag, from) => {
      if (!tag) return -1;
      let at = raw.get(tag) ?? 0;
      if (at >= 0 && at <= from) {
        const shut = new RegExp(`</${tag}>`, 'gi');
        shut.lastIndex = from;
        raw.set(tag, at = shut.exec(text)?.index ?? -1);
      }
      return at < 0 ? -1 : endOfLine(at);
    },
  };
}

/** The empty lines between two that follow each other in one text: none, in a tight list. */
export const tightAfter = (text: string, units: readonly TextUnit[], j: number): boolean => {
  if (j < 0 || j + 1 >= units.length) return false;
  const end = text.indexOf('\n', units[j].to);
  const next = text.indexOf('\n', end + 1);
  return next < 0 || next >= units[j + 1].from;
};

/** The sign of a point's mark: "*" of "* a", ")" of "2) a". */
export const signOf = (unit: TextUnit): string => unit.mark.slice(-1);

/** A point's text with another mark, what is indented under it moved with it. */
export function withMark(text: string, unit: TextUnit, mark: string): string {
  if (!unit.list || mark === unit.mark) return text;
  const at = text.indexOf(unit.mark);
  const wider = mark.length - unit.mark.length;
  const [first, ...rest] = text.split('\n');
  const line = first.slice(0, at) + mark + first.slice(at + unit.mark.length);
  if (wider === 0) return [line, ...rest].join('\n');
  // Never so far out that it falls out of its point.
  const least = at + mark.length + 1;
  return [line, ...rest.map(l => { const far = indentOf(l); return !l.trim() || far < at + 2 ? l : wider > 0 ? ' '.repeat(wider) + l : outBy(l, Math.min(-wider, Math.max(0, far - least))); })].join('\n');
}

/** A point's text `to` in, what is under it moved with it: one further out would take the next as its own. */
export function asFarIn(text: string, to: number): string {
  const far = indentOf(text.slice(0, 4));
  return far === to ? text : text.split('\n').map(l => (!l.trim() ? l : to > far ? ' '.repeat(to - far) + l : outBy(l, far - to))).join('\n');
}

/** What a point holds, as a text of its own: its line without the mark, and what is under it moved out; `pad` is how far in it was. */
export function contentOf(text: string, unit: TextUnit): { text: string; pad: number } {
  const [line, ...under] = text.slice(unit.from, unit.to).split('\n');
  const margin = line.indexOf(unit.mark);
  let pad = 0;
  for (const l of under) { const far = l.trim() ? indentOf(l) : 0; if (far > margin + 1 && (pad === 0 || far < pad)) pad = far; }
  const head = line.slice(margin + unit.mark.length).trimStart();
  return { text: [head, ...under.map(l => outBy(l, pad))].join('\n'), pad };
}

/** A point's text again, holding `content`, what is under its line `pad` in. */
export function withContent(text: string, unit: TextUnit, content: string, pad: number): string {
  const start = text.slice(unit.from, text.indexOf(unit.mark, unit.from) + unit.mark.length);
  return `${start} ${content.split('\n').map((l, i) => (i > 0 && l.trim() ? ' '.repeat(Math.max(pad, start.length + 1)) + l : l)).join('\n')}`;
}

export const readUnits = (text: string): TextUnit[] => unitsOf(withLf(text));
