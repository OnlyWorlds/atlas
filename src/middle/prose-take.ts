/**
 * What somebody else changed in an open text, made in its editor (`core/page-merge.ts` says what): each paragraph and
 * each point of a list they put in or took away on its own, and in one they changed only from its first word that
 * differs to its last. The caret and all that is typed stay where they are, and undo takes back only what was typed here
 * (`prose-undo.ts`).
 */
import type { Editor, JSONContent } from '@tiptap/core';
import { Fragment, type Node as ProseNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import type { MergeEdit } from '../core/page-merge';
import { listsIn } from '../core/page-pieces';
import { inOneOrder } from '../core/page-text';
import { readUnits } from '../core/page-units';
import { bringsTheirs } from './prose-undo';
import { readBlocks } from './story-reader';
import { serializeDocToMarkdown } from './writing-workspace-markdown';

/** A block of the editor and the units it writes (`from` of them stand before it); a list's are its points, by where they begin. */
interface Block { node: ProseNode; pos: number; from: number; count: number; points: number[] | null; gone: boolean }

/** The letters and digits of a text, without what the editor writes its own way: the marks a line begins with, and signs written by a name. */
const lettersIn = (markdown: string): string =>
  markdown.replace(/^(?:[-*+>]|[ \t]|\d{1,9}\\?[.)])+/gm, '').replace(/&(?:lt|gt|quot|amp);/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** False, and nothing is changed, where the units are not to be told apart in the editor, or it would not say `text` then. */
export function takeEdits(editor: Editor, edits: readonly MergeEdit[], text?: string): boolean {
  const { doc, schema } = editor.state;
  const written = (node: ProseNode): string => serializeDocToMarkdown(node.type === schema.topNodeType ? node.toJSON() as JSONContent : { type: 'doc', content: [node.toJSON() as JSONContent] });
  const read = (markdown: string): ProseNode[] =>
    (markdown ? readBlocks(markdown) : []).map(json => schema.nodeFromJSON(json));

  const blocks: Block[] = [];
  let total = 0;
  doc.forEach((node, pos) => {
    const count = readUnits(written(node)).length;
    const points: number[] = [];
    if (node.type.name === 'bulletList' || node.type.name === 'orderedList') node.forEach((_, at) => points.push(pos + 1 + at));
    if (count > 0) blocks.push({ node, pos, from: total, count, points: points.length === count ? points : null, gone: false });
    total += count;
  });
  if (total !== readUnits(serializeDocToMarkdown(editor.getJSON())).length || edits.some(e => e.at + (e.drop ? 1 : 0) > total)) return false;

  const tr = editor.state.tr;
  // From the end, so what is still to change stands where it stood.
  const todo = edits.slice().sort((a, b) => a.at - b.at);
  try {
    for (let k = blocks.length - 1; k >= -1; k--) {
      const block = blocks[k] as Block | undefined;
      const left = blocks[k] ?? null;
      const right = blocks[k + 1] ?? null;
      const stop = block ? block.from + block.count : 0;
      // Between this block and the next one.
      const beside = todo[todo.length - 1];
      if (beside && beside.at === stop) { todo.pop(); putBetween(tr, left, right, read(beside.put)); }
      if (!block) break;
      const inside: MergeEdit[] = [];
      while (todo.length > 0 && (todo[todo.length - 1].at > block.from || (todo[todo.length - 1].at === block.from && todo[todo.length - 1].drop))) inside.push(todo.pop()!);
      if (block.points) for (const edit of inside) changePoint(tr, block, edit, read(edit.put));
      else if (inside.length > 0) {
        const text = written(block.node);
        const units = readUnits(text);
        // What lies between two of it stays as it is: points kept as typed stand as close as they stood.
        const gap = (n: number): string => (units[n - 1] && units[n] ? text.slice(units[n - 1].to, units[n].from) : '');
        let whole = '';
        let after = -1;
        let list = '';
        const add = (part: string, n: number, own: boolean): void => {
          const there = readUnits(part);
          // As close as in the list both are in: a point right under a paragraph would be more of its words.
          const beside = own && after === n - 1 ? gap(n) : units[n].list && there[0]?.list === units[n].list && list === units[n].list ? gap(n) || gap(n + 1) : '';
          whole += (whole && (beside || '\n\n')) + part;
          list = there[there.length - 1]?.list ?? '';
          after = own ? n : -2;
        };
        units.forEach((unit, n) => {
          const edit = inside.find(e => e.at === block.from + n);
          if (edit?.put) add(edit.put, n, false);
          if (!edit?.drop) add(text.slice(unit.from, unit.to), n, true);
        });
        const next = read(whole);
        const goesOn = (one: ProseNode | undefined, list: Block | null): boolean => !!list?.points && !list.gone && one?.type === list.node.type;
        if (next.length > 0 && !goesOn(next[0], blocks[k - 1] ?? null) && !goesOn(next[next.length - 1], right)) become(tr, block.node, block.pos, next);
        else {
          if (next.length > 0) putBetween(tr, blocks[k - 1] ?? null, right, next);
          takeAway(tr, block);
        }
      }
      // What comes before its first point, which is gone or another now, stands between it and the block before.
      const first = inside.find(e => e.at === block.from && block.points && e.put && block.gone);
      if (first) putBetween(tr, blocks[k - 1] ?? null, right, read(first.put));
    }
  } catch (err) {
    console.warn('[prose-take] drawn anew instead', err);
    return false;
  }
  if (text !== undefined) {
    // Read whole only where that isn't plain already: a bare address is a link to the editor, its words there twice.
    const said = lettersIn(written(tr.doc));
    if (said !== lettersIn(text) && said !== lettersIn(writtenBy(editor, text) ?? '')) return false;
    // Numbers that don't run on have no form in a list of the editor's: it is opened anew, the list in it as typed.
    const units = readUnits(text);
    const lists = listsIn(units);
    const years = units.filter((_, i) => lists[i]?.runs === false).map(u => `${u.number} ${lettersIn(u.says)}`);
    if (years.length > 0) {
      const there = new Set(readUnits(written(tr.doc)).map(u => `${u.number} ${lettersIn(u.says)}`));
      if (years.some(point => !there.has(point))) return false;
    }
  }
  if (!tr.docChanged) return true;
  editor.view.dispatch(bringsTheirs(editor.state, tr).setMeta('preventUpdate', true));
  return true;
}

/** Blocks parted into those that go on in the list on their left, those between, and those that belong to the list on their right. */
function parted(next: readonly ProseNode[], left: ProseNode | null, right: ProseNode | null): [Fragment, ProseNode[], Fragment] {
  let [from, to] = [0, next.length];
  let [head, tail] = [Fragment.empty, Fragment.empty];
  while (left && from < to && next[from].type === left.type) head = head.append(next[from++].content);
  while (right && to > from && next[to - 1].type === right.type) tail = next[--to].content.append(tail);
  return [head, next.slice(from, to), tail];
}

function putBetween(tr: Transaction, left: Block | null, right: Block | null, next: readonly ProseNode[]): void {
  const [head, middle, tail] = parted(next, left?.points ? left.node : null, right?.points && !right.gone ? right.node : null);
  const end = left ? left.pos + left.node.nodeSize : 0;
  if (tail.size > 0) tr.insert(tr.mapping.map(right!.pos) + 1, tail);
  // Right after the last block that says something: before an empty one the caret may be in.
  if (middle.length > 0) tr.insert(end, middle);
  if (head.size > 0) tr.insert(end - 1, head);
}

/** One point of a list: changed, taken away, or with others put before it. */
function changePoint(tr: Transaction, block: Block, edit: MergeEdit, next: readonly ProseNode[]): void {
  const pos = block.points![edit.at - block.from];
  // The last of what is put for a point is what it became; the others come before it.
  const points = next.length === 1 && next[0].type === block.node.type ? next[0] : null;
  if (edit.drop && points) {
    become(tr, block.node.child(edit.at - block.from), pos, [points.lastChild!]);
    if (points.childCount > 1) tr.insert(pos, points.content.cut(0, points.content.size - points.lastChild!.nodeSize));
    // The first says at which number the list begins.
    if (edit.at === block.from && points.attrs.start !== block.node.attrs.start) tr.setNodeMarkup(tr.mapping.map(block.pos, -1), undefined, { ...block.node.attrs, start: points.attrs.start as number });
    return;
  }
  if (edit.drop) {
    const list = tr.doc.resolve(pos).parent;
    // The last of its points goes with its list; what is put there instead comes between the blocks beside it.
    if (list.childCount === 1) { takeAway(tr, block); return; }
    tr.delete(pos, pos + list.child(tr.doc.resolve(pos).index()).nodeSize);
  }
  const at = tr.doc.resolve(pos);
  const [head, middle, tail] = parted(next, block.node, block.node);
  if (middle.length === 0) { if (head.size > 0) tr.insert(pos, head); return; }
  if (tail.size > 0) tr.insert(pos, tail);
  const after = tr.doc.resolve(pos);
  const begins = at.index() === 0 && head.size === 0;
  if (begins) { tr.insert(pos - 1, middle); return; }
  if (after.index() >= after.parent.childCount) tr.insert(pos + 1, middle);
  else {
    // Between two of its points: two lists, the second going on where the first ended.
    const start = (block.node.attrs.start as number | undefined) ?? 1;
    if (after.index() === 0) tr.insert(pos, head);
    const cut = after.index() === 0 ? pos + head.size : pos;
    tr.split(cut);
    if (block.node.type.name === 'orderedList') tr.setNodeMarkup(cut + 1, undefined, { ...block.node.attrs, start: start + edit.at - block.from + (edit.drop && head.size > 0 ? 1 : 0) });
    tr.insert(cut + 1, middle);
    if (after.index() === 0) return;
  }
  if (head.size > 0) tr.insert(pos, head);
}

function takeAway(tr: Transaction, block: Block): void {
  block.gone = true;
  const pos = tr.mapping.map(block.pos);
  if (tr.doc.childCount > 1) tr.delete(pos, pos + tr.doc.nodeAt(pos)!.nodeSize);
  else tr.replaceWith(0, tr.doc.content.size, tr.doc.type.schema.nodes.paragraph.create());
}

/** One block of the editor becomes others: where it is one of the same kind, only what differs changes. */
function become(tr: Transaction, node: ProseNode, pos: number, next: readonly ProseNode[]): void {
  const one = next.length === 1 ? next[0] : null;
  if (!one || (one.type !== node.type && !(one.isTextblock && node.isTextblock)) || one.type.spec.code !== node.type.spec.code) {
    tr.replaceWith(pos, pos + node.nodeSize, next);
    return;
  }
  if (node.isTextblock) becomeText(tr, node, pos, one); else becomeBlocks(tr, node, pos, one);
  if (!node.sameMarkup(one)) tr.setNodeMarkup(pos, one.type, one.attrs);
  const made = tr.doc.nodeAt(pos);
  if (!made?.eq(one)) tr.replaceWith(pos, pos + (made?.nodeSize ?? 0), one);
}

/** What stands at each place in a text block, a chip and a line break as one letter. */
const lettersOf = (node: ProseNode): string => node.textBetween(0, node.content.size, '', '\uFFFC');
/** A letter, a digit, a mark on one, or half of a sign that takes two. */
const LETTER = /[\p{L}\p{N}\p{M}_\u200D\uD800-\uDFFF]/u;
const inWord = (text: string, at: number): boolean => at > 0 && at < text.length && LETTER.test(text[at - 1]) && LETTER.test(text[at]);

/**
 * From the first word that differs to the last, and in code and a block kept as typed line by line: of words that are
 * there still no letter is put in anew, so undo finds its own whole, and never half of one of theirs.
 */
function becomeText(tr: Transaction, node: ProseNode, pos: number, one: ProseNode): void {
  const [was, is] = [lettersOf(node), lettersOf(one)];
  /** What stands from `from` to `to` becomes what stands from `at` to `end` in the other. */
  const change = (from: number, to: number, at: number, end: number): void => {
    const { empty, head } = tr.selection;
    const caret = head - pos - 1;
    tr.replace(pos + 1 + from, pos + 1 + to, one.slice(at, end));
    // In a word that is another now, the caret is as far in it as it was.
    if (empty && caret > from && caret < to) tr.setSelection(TextSelection.create(tr.doc, pos + 1 + Math.min(caret, from + end - at)));
  };
  if (node.type.spec.code) {
    const [mine, theirs] = [was, is].map(text => text.split('\n'));
    const ids = new Map<string, number>();
    const idOf = (line: string): number => { let id = ids.get(line); if (id === undefined) ids.set(line, id = ids.size); return id; };
    const to = inOneOrder(mine.map(idOf), theirs.map(idOf));
    const placesOf = (lines: string[]): number[] => { let at = 0; return [...lines.map(l => { const place = at; at += l.length + 1; return place; }), at]; };
    const [atMine, atTheirs] = [placesOf(mine), placesOf(theirs)];
    for (let i = mine.length, j = theirs.length; i >= 0;) {
      let k = i - 1;
      while (k >= 0 && to[k] < 0) k--;
      const l = k >= 0 ? to[k] : -1;
      // Between two lines both have; the break after each line goes with it, and after the last there is none.
      const [n, m] = [i - k - 1, j - l - 1];
      if (n === m) for (let x = n - 1; x >= 0; x--) {
        const [p, q] = [k + 1 + x, l + 1 + x];
        const [from, end, at, stop] = apart(mine[p], theirs[q]);
        if (from < end || at < stop) change(atMine[p] + from, atMine[p] + end, atTheirs[q] + at, atTheirs[q] + stop);
      } else if (i < mine.length) change(atMine[k + 1], atMine[i], atTheirs[l + 1], atTheirs[j]);
      else if (k >= 0) change(atMine[k + 1] - 1, was.length, atTheirs[l + 1] - 1, is.length);
      else change(0, was.length, 0, is.length);
      [i, j] = [k, l];
    }
    return;
  }
  let start = node.content.findDiffStart(one.content);
  if (start === null) return;
  while (inWord(was, start) || inWord(is, start)) start--;
  let { a, b } = node.content.findDiffEnd(one.content)!;
  // The same letters at both ends of what differs are counted once.
  const over = start - Math.min(a, b);
  if (over > 0) { a += over; b += over; }
  while (inWord(was, a) || inWord(is, b)) { a++; b++; }
  change(start, a, start, b);
}

/** The words two lines differ in: from and to in the one, and in the other. */
function apart(a: string, b: string): [number, number, number, number] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  if (start === a.length && start === b.length) return [start, start, start, start];
  while (inWord(a, start) || inWord(b, start)) start--;
  let [end, stop] = [a.length, b.length];
  while (end > start && stop > start && a[end - 1] === b[stop - 1]) { end--; stop--; }
  while (inWord(a, end) || inWord(b, stop)) { end++; stop++; }
  return [start, end, start, stop];
}

/** What a point holds, or a list: each block of it on its own, found again by its first line. */
function becomeBlocks(tr: Transaction, node: ProseNode, pos: number, one: ProseNode): void {
  const [was, is] = [node, one].map(n => Array.from({ length: n.childCount }, (_, i) => n.child(i)));
  const ids = new Map<string, number>();
  const idOf = (n: ProseNode): number => { const key = `${n.type.name} ${n.isTextblock ? '' : n.firstChild?.textContent ?? ''}`; let id = ids.get(key); if (id === undefined) ids.set(key, id = ids.size); return id; };
  const to = inOneOrder(was.map(idOf), is.map(idOf));
  const places: number[] = [];
  let at = pos + 1;
  for (const child of was) { places.push(at); at += child.nodeSize; }
  for (let i = was.length, j = is.length; i > 0 || j > 0;) {
    // Back to the one before that both have, with what stands between in each.
    let k = i - 1;
    while (k >= 0 && to[k] < 0) k--;
    const l = k >= 0 ? to[k] : -1;
    const [mine, theirs] = [was.slice(k + 1, i), is.slice(l + 1, j)];
    if (mine.length === theirs.length) for (let n = mine.length - 1; n >= 0; n--) become(tr, mine[n], places[k + 1 + n], [theirs[n]]);
    else if (mine.length > 0) tr.replaceWith(places[k + 1], places[i - 1] + was[i - 1].nodeSize, theirs);
    else if (theirs.length > 0) tr.insert(i < was.length ? places[i] : pos + node.nodeSize - 1, theirs);
    if (k >= 0 && !was[k].eq(is[l])) become(tr, was[k], places[k], [is[l]]);
    [i, j] = [k < 0 ? 0 : k, k < 0 ? 0 : l];
  }
}

/** What the editor would write of a text, were it opened with it; null for one it can't hold. */
export function writtenBy(editor: Editor, markdown: string): string | null {
  try {
    // Not asked whether its own rules allow it: the editor opens a point that begins with a heading all the same.
    return serializeDocToMarkdown(editor.schema.nodeFromJSON({ type: 'doc', content: readBlocks(markdown) }).toJSON() as JSONContent);
  } catch { return null; }
}
