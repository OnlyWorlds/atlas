/**
 * What two people write in, of a text (`page-merge.ts`): its paragraphs, and in a list its points, each with whatever is
 * indented under it. Pure, one pass over the lines.
 *
 * A point says the same whatever its number and mark are ("2. rope" and "3. rope", "* rope" and "- rope"), and however
 * far what is under it is indented with them. A list may stand right under a paragraph's last line. Code is read as code.
 */
import { withLf, type Paragraph } from './page-text';

export interface TextUnit extends Paragraph {
  /** The kind of list it is a point of: '-', '1.' or '1)'; '' for a paragraph. */
  list: '' | '-' | '1.' | '1)';
  /** A point's mark as it is written, and its number. */
  mark: string;
  number: number;
}

const MARK = /^( {0,3})([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const FENCE = /^ *(`{3,}|~{3,})/;
/** A line that ends a point it stands under with no indent: a heading, a quote or code. */
const OTHER = /^ {0,3}(?:#{1,6}(?: |$)|>|`{3}|~{3})/;
const isRule = (line: string): boolean => '-*_'.includes(line[line.length - 1]) && /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.replace(/[ \t]/g, ''));
const indentOf = (line: string): number => { let n = 0; while (line[n] === ' ' || line[n] === '\t') n++; return line[0] === '\t' ? Math.max(n, 4) : n; };

/** The units of a text whose line ends are LF. */
export function unitsOf(text: string): TextUnit[] {
  const out: TextUnit[] = [];
  let unit: TextUnit | null = null;
  let lines: string[] = [];
  let [margin, under] = [0, 0];
  /** The fence of the code one is in. */
  let fence = '';
  let empty = 0;
  const close = (): void => {
    if (!unit) return;
    unit.says = lines.join('\n');
    out.push(unit);
    unit = null;
  };
  const begin = (from: number, line: string, mark: RegExpExecArray | null): void => {
    close();
    const sign = mark?.[2] ?? '';
    const numbered = /^\d/.test(sign);
    unit = { from, to: from + line.length, says: '', list: !sign ? '' : !numbered ? '-' : sign.endsWith('.') ? '1.' : '1)', mark: sign, number: numbered ? parseInt(sign, 10) : 0 };
    margin = mark ? mark[1].length : 0;
    under = mark ? margin + sign.length + 1 : 0;
    lines = [mark ? `${unit.list} ${line.slice(mark[0].length)}`.trimEnd() : line];
    empty = 0;
  };
  const add = (at: number, line: string): void => {
    for (; empty > 0; empty--) lines.push('');
    lines.push(unit!.list ? line.slice(Math.min(under, indentOf(line))) : line);
    unit!.to = at + line.length;
  };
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
    if (fence) {
      if (open) add(from, line); else begin(from, line, null);
      const shut = FENCE.exec(line)?.[1];
      if (shut && shut[0] === fence[0] && shut.length >= fence.length && line.trim() === shut) fence = '';
      continue;
    }
    // What a line begins with says whether it can be any of these; most begin with a letter.
    const sign = line[indentOf(line)];
    const mark = !'-*+0123456789'.includes(sign) || isRule(line) ? null : MARK.exec(line);
    if (open?.list && indentOf(line) > margin + 1) add(from, line);
    // A number other than one, or a mark alone, begins no list under a line of a paragraph.
    else if (mark && (!open || open.list || (mark[0].length < line.length && (/^1?\D$/.test(mark[2]))))) begin(from, line, mark);
    else if (open && !(open.list && (empty > 0 || isRule(line) || OTHER.test(line)))) add(from, line);
    else begin(from, line, null);
    fence = (sign === '`' || sign === '~' ? FENCE.exec(line)?.[1] : undefined) ?? (mark ? FENCE.exec(line.slice(mark[0].length))?.[1] : undefined) ?? '';
  }
  close();
  return out;
}

/** The empty lines between two that follow each other in one text: none, in a tight list. */
export const tightAfter = (text: string, units: readonly TextUnit[], j: number): boolean => {
  if (j < 0 || j + 1 >= units.length) return false;
  const end = text.indexOf('\n', units[j].to);
  const next = text.indexOf('\n', end + 1);
  return next < 0 || next >= units[j + 1].from;
};

/** A point's text with another mark, what is indented under it moved with it. */
export function withMark(text: string, unit: TextUnit, mark: string): string {
  if (!unit.list || mark === unit.mark) return text;
  const at = text.indexOf(unit.mark);
  const wider = mark.length - unit.mark.length;
  const [first, ...rest] = text.split('\n');
  const line = first.slice(0, at) + mark + first.slice(at + unit.mark.length);
  if (wider === 0) return [line, ...rest].join('\n');
  return [line, ...rest.map(l => (!l.startsWith(' ') ? l : wider > 0 ? ' '.repeat(wider) + l : l.slice(Math.min(-wider, Math.max(0, indentOf(l) - 1)))))].join('\n');
}

/** What a point holds, as a text of its own: its line without the mark, and what is under it moved out; `pad` is how far in it was. */
export function contentOf(text: string, unit: TextUnit): { text: string; pad: number } {
  const [line, ...under] = text.slice(unit.from, unit.to).split('\n');
  const pad = indentOf(under.find(l => l.trim()) ?? '');
  const head = line.slice(line.indexOf(unit.mark) + unit.mark.length).trimStart();
  return { text: [head, ...under.map(l => l.slice(Math.min(pad, indentOf(l))))].join('\n'), pad };
}

/** A point's text again, holding `content`, what is under its line `pad` in. */
export function withContent(text: string, unit: TextUnit, content: string, pad: number): string {
  const start = text.slice(unit.from, text.indexOf(unit.mark, unit.from) + unit.mark.length);
  return `${start} ${content.split('\n').map((l, i) => (i > 0 && l.trim() ? ' '.repeat(Math.max(pad, start.length + 1)) + l : l)).join('\n')}`;
}

export const readUnits = (text: string): TextUnit[] => unitsOf(withLf(text));
