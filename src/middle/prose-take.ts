/**
 * What somebody else changed in an open text, made in its editor (`core/page-merge.ts` says what): each paragraph they
 * put in or took away on its own, and in one they changed the letters that differ alone. The caret and all that is
 * typed stay where they are, and undo takes back only what was typed here.
 */
import type { Editor, JSONContent } from '@tiptap/core';
import type { Node as ProseNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { MergeEdit } from '../core/page-merge';
import { paragraphsOf } from '../core/page-text';
import { convertLinkMarksToChips } from './writing-workspace-load';
import { serializeDocToMarkdown } from './writing-workspace-markdown';

/** False, and nothing is changed, where the paragraphs are not to be told apart in the editor. */
export function takeEdits(editor: Editor, edits: readonly MergeEdit[]): boolean {
  const { doc, schema } = editor.state;
  const written = (node: ProseNode): string => serializeDocToMarkdown({ type: 'doc', content: [node.toJSON() as JSONContent] });
  const read = (markdown: string): ProseNode[] =>
    (convertLinkMarksToChips(editor.markdown!.parse(markdown)).content ?? []).map(json => schema.nodeFromJSON(json));

  /** Each block of the editor: where it is, and its paragraphs (`from` of them stand before it). */
  const blocks: { node: ProseNode; pos: number; from: number; count: number }[] = [];
  let total = 0;
  doc.forEach((node, pos) => {
    const count = paragraphsOf(written(node)).length;
    blocks.push({ node, pos, from: total, count });
    total += count;
  });
  if (total !== paragraphsOf(serializeDocToMarkdown(editor.getJSON())).length || edits.some(e => e.at + (e.drop ? 1 : 0) > total)) return false;

  const byPlace = new Map(edits.map(e => [e.at, e]));
  const tr = editor.state.tr;
  try {
    for (const { node, pos, from, count } of blocks.slice().reverse()) {
      if (count === 0) continue;
      const end = pos + node.nodeSize;
      // What comes after its last paragraph stands right after it: before an empty one the caret may be in.
      const next = byPlace.get(from + count);
      if (next && next.put.length > 0 && !next.drop) tr.insert(end, next.put.flatMap(read));
      const inside = Array.from({ length: count }, (_, k) => byPlace.get(from + k)).filter((e): e is MergeEdit => !!e && (e.drop || e.at > from));
      if (inside.length === 0) continue;
      if (count === 1) {
        become(tr, node, pos, inside[0].put.flatMap(read));
        continue;
      }
      const text = written(node);
      const own = paragraphsOf(text);
      const parts: string[] = [];
      own.forEach((p, k) => {
        const e = byPlace.get(from + k);
        if (e && (k > 0 || e.drop)) parts.push(...e.put);
        if (!e?.drop) parts.push(text.slice(p.from, p.to));
      });
      become(tr, node, pos, parts.length > 0 ? read(parts.join('\n\n')) : []);
    }
    const head = byPlace.get(0);
    if (head && !head.drop && head.put.length > 0) tr.insert(0, head.put.flatMap(read));
  } catch (err) {
    console.warn('[prose-take] drawn anew instead', err);
    return false;
  }
  if (!tr.docChanged) return true;
  editor.view.dispatch(tr.setMeta('addToHistory', false).setMeta('preventUpdate', true));
  return true;
}

/** One block of the editor becomes others: where it is one of the same kind, only the letters that differ change. */
function become(tr: Transaction, node: ProseNode, pos: number, next: readonly ProseNode[]): void {
  const one = next.length === 1 ? next[0] : null;
  if (one && one.isTextblock && node.isTextblock && one.type.spec.code === node.type.spec.code) {
    const start = node.content.findDiffStart(one.content);
    if (start !== null) {
      let { a, b } = node.content.findDiffEnd(one.content)!;
      // The same letters at both ends of what differs are counted once.
      const over = start - Math.min(a, b);
      if (over > 0) { a += over; b += over; }
      tr.replace(pos + 1 + start, pos + 1 + a, one.slice(start, b));
    }
    if (!node.sameMarkup(one)) tr.setNodeMarkup(pos, one.type, one.attrs);
    return;
  }
  if (next.length > 0) tr.replaceWith(pos, pos + node.nodeSize, next);
  else if (tr.doc.childCount > 1) tr.delete(pos, pos + node.nodeSize);
  else tr.delete(pos + 1, pos + 1 + node.content.size);
}
