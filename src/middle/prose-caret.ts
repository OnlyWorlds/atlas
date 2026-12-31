/**
 * Where the caret is in an open text, told by the letters round it, so it is found again in an editor drawn anew
 * (`share-room.ts`): the same text may be a list there and here a block kept as typed, its marks and signs in it.
 */
import type { Editor } from '@tiptap/core';
import type { Node as ProseNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { inOneOrder } from '../core/page-text';

export interface CaretPlace {
  /** The letters of each line, and the line the caret is in, or the head of what is selected. */
  lines: string[];
  line: number;
  /** How many of its letters stand before the caret, and what stands between the last of them and it. */
  before: number;
  tail: string;
}

interface Line { text: string; from: number; letters: string; /** Where its words begin, after its marks. */ words: number }

const LETTER = /[\p{L}\p{N}]/u;
/** What a line begins with in a block kept as typed: a list's marks, a quote's, a heading's. */
const MARKS = /^(?:[-*+>#]|[ \t]|\d{1,9}\\?[.)](?=\s))*/;
const isFence = (text: string): boolean => /^[ \t>]*(?:`{3}|~{3})/.test(text);

function linesOf(doc: ProseNode): Line[] {
  const out: Line[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let from = pos + 1;
    for (const text of node.textBetween(0, node.content.size, '', leaf => (leaf.type.name === 'hardBreak' ? '\n' : '\uFFFC')).split('\n')) {
      const words = MARKS.exec(text)![0].length;
      // No caret goes among the signs of a fence, nor is its language a word.
      out.push({ text, from, words, letters: isFence(text) ? '' : [...text.slice(words)].filter(c => LETTER.test(c)).join('') });
      from += text.length + 1;
    }
    return false;
  });
  return out;
}

export function caretPlace(editor: Editor): CaretPlace {
  const { doc, selection: { head } } = editor.state;
  const lines = linesOf(doc);
  let line = 0;
  lines.forEach((l, i) => { if (l.from <= head) line = i; });
  const { text, from, words, letters } = lines[line] ?? { text: '', from: 0, words: 0, letters: '' };
  const left = text.slice(words, Math.max(words, head - from));
  const before = letters ? [...left].filter(c => LETTER.test(c)).join('').length : 0;
  let tail = left.length;
  while (tail > 0 && !LETTER.test(left[tail - 1]) && !/[\uDC00-\uDFFF]/.test(left[tail - 1])) tail--;
  return { lines: lines.map(l => l.letters), line, before, tail: before > 0 ? left.slice(tail) : '' };
}

/** After so many letters of a line, and what stood after them there, no sign of a comment or a tag. */
function placeIn({ text, from, words }: Line, letters: number, tail = ''): number {
  let at = words;
  for (let left = letters; left > 0 && at < text.length;) { const c = String.fromCodePoint(text.codePointAt(at)!); if (LETTER.test(c)) left -= c.length; at += c.length; }
  // Before the first letter: not between the signs in front of it.
  if (letters === 0) while (at < text.length && !LETTER.test(text[at])) at++;
  else if (!/[<>`~]|--/.test(tail)) for (const c of tail) { if (text[at] !== c) break; at++; }
  return from + at;
}

/** The caret among the same letters; where their line is gone, at the end of the one before. */
export function putCaret(editor: Editor, { lines, line, before, tail }: CaretPlace): void {
  const { doc, tr } = editor.state;
  const now = linesOf(doc);
  const ids = new Map<string, number>();
  let none = 0;
  const idOf = (letters: string): number => { if (!letters) return --none; let id = ids.get(letters); if (id === undefined) ids.set(letters, id = ids.size); return id; };
  const to = inOneOrder(lines.map(idOf), now.map(l => idOf(l.letters)));
  let at: number;
  if (to[line] >= 0) at = placeIn(now[to[line]], before, tail);
  else {
    // Changed, or put together with another: between the two beside it that are still there.
    let [first, end] = [line, line];
    while (first >= 0 && to[first] < 0) first--;
    while (end < lines.length && to[end] < 0) end++;
    const [from, stop] = [first < 0 ? 0 : to[first], end < lines.length ? to[end] : now.length];
    const words = (lines[line] ?? '').slice(0, before);
    // The very line, somewhere else now; the last that begins so; or the one before it.
    let k = lines[line] ? now.findIndex((l, n) => l.letters === lines[line] && !to.includes(n)) : -1;
    if (k < 0) k = stop - 1;
    while (words && k >= from && now[k].letters !== lines[line] && !now[k].letters.includes(words)) k--;
    if (now[k] && now[k].letters === lines[line] && lines[line]) at = placeIn(now[k], before, tail);
    else if (words && k >= from) at = placeIn(now[k], now[k].letters.indexOf(words) + words.length, tail);
    else {
      let last = first < 0 ? 0 : from;
      if (first < 0) while (last < now.length - 1 && !now[last].letters) last++;
      at = now[last] ? (first < 0 ? placeIn(now[last], 0) : placeIn(now[last], now[last].letters.length, now[last].text.slice(now[last].words).replace(/^[^]*[\p{L}\p{N}]/u, ''))) : 0;
    }
  }
  editor.view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(Math.min(at, doc.content.size)), -1)));
}
