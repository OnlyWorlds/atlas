/**
 * What somebody else changed in an open text, made in its editor (`core/page-merge.ts` says what): each paragraph and
 * each point of a list they put in or took away on its own, and in one they changed only from its first letter that
 * differs to its last. The caret and all that is typed stay where they are, and undo takes back only what was typed here
 * (`prose-undo.ts`).
 */
import type { Editor, JSONContent } from '@tiptap/core';
import { Fragment, type Node as ProseNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { MergeEdit } from '../core/page-merge';
import { inOneOrder } from '../core/page-text';
import { readUnits } from '../core/page-units';
import { bringsTheirs } from './prose-undo';
import { readBlocks } from './story-reader';
import { serializeDocToMarkdown } from './writing-workspace-markdown';

/** A block of the editor and the units it writes (`from` of them stand before it); a list's are its points, by where they begin. */
interface Block { node: ProseNode; pos: number; from: number; count: number; points: number[] | null; gone: boolean }

/** False, and nothing is changed, where the units are not to be told apart in the editor. */
export function takeEdits(editor: Editor, edits: readonly MergeEdit[]): boolean {
  const { doc, schema } = editor.state;
  const written = (node: ProseNode): string => serializeDocToMarkdown({ type: 'doc', content: [node.toJSON() as JSONContent] });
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
        const add = (part: string, n: number, own: boolean): void => {
          const beside = own && after === n - 1 ? gap(n) : units[n].list && readUnits(part)[0]?.list === units[n].list ? gap(n) || gap(n + 1) : '';
          whole += (whole && (beside || '\n\n')) + part;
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

/** From the first letter that differs to the last. */
function becomeText(tr: Transaction, node: ProseNode, pos: number, one: ProseNode): void {
  const start = node.content.findDiffStart(one.content);
  if (start === null) return;
  let { a, b } = node.content.findDiffEnd(one.content)!;
  // The same letters at both ends of what differs are counted once.
  const over = start - Math.min(a, b);
  if (over > 0) { a += over; b += over; }
  tr.replace(pos + 1 + start, pos + 1 + a, one.slice(start, b));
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
    const doc = editor.schema.nodeFromJSON({ type: 'doc', content: readBlocks(markdown) });
    doc.check();
    return serializeDocToMarkdown(doc.toJSON() as JSONContent);
  } catch { return null; }
}
