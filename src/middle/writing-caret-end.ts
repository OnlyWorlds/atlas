/** The caret put after a story's last letter, its line in sight above what stands over the room's foot. */
import type { Editor } from '@tiptap/core';
import { Selection, TextSelection } from '@tiptap/pm/state';
import { isKeptBlock } from '../core/kept-as-typed';

export function caretAfterLastLetter(editor: Editor): void {
  const { state, view } = editor;
  let last = -1;
  // What stands as typed (a table, a comment) is no place to write on in: the empty line after it is.
  let kept = false;
  state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.content.size > 0 || kept) {
      last = pos + 1 + node.content.size;
      kept = isKeptBlock(node.type.name, node.attrs);
    }
    return false;
  });
  const at = last < 0 ? Selection.atEnd(state.doc) : TextSelection.create(state.doc, last);
  view.focus();
  view.dispatch(state.tr.setSelection(at).scrollIntoView());
}
