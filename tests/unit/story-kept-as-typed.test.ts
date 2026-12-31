/**
 * What the editor can't show stays in the story: a text from elsewhere is opened, one letter is typed in it, and
 * everything else in it is still there. Through the real editor, as the writing room, a knowledge entry and a page's
 * text mount it.
 */
import { describe, it, expect } from 'vitest';
import { mountWorkspaceEditor, type WorkspaceEditorHandle } from '../../src/middle/writing-workspace-editor';

const open = (story: string): WorkspaceEditorHandle =>
  mountWorkspaceEditor({ target: document.createElement('div'), initialMarkdown: story, onUpdate: () => {} });

/** The story as it is saved after one letter typed at the end of it. */
function typedIn(story: string): string {
  const h = open(story);
  try {
    const { state, view } = h.editor;
    let end = 1;
    state.doc.descendants((node, pos) => { if (node.isTextblock) end = pos + 1 + node.content.size; });
    view.dispatch(state.tr.insertText('Q', end));
    return h.getMarkdown();
  } finally {
    h.destroy();
  }
}

const TABLE = '| who | *where* |\n|:----|--:|\n| Kira | the_mill  |';

describe('a letter typed in a story takes nothing else out of it', () => {
  it('a table', () => {
    expect(typedIn(`Before.\n\n${TABLE}\n\nAfter.`)).toBe(`Before.\n\n${TABLE}\n\nAfter.Q`);
  });

  it('a comment', () => {
    expect(typedIn('Before.\n\n<!-- a note -->\n\nAfter.')).toBe('Before.\n\n<!-- a note -->\n\nAfter.Q');
  });

  it("a link's definition", () => {
    expect(typedIn('By the [mill].\n\n[mill]: https://x.test/mill_1\n\nAfter.')).toContain('\n\n[mill]: https://x.test/mill_1\n\nAfter.Q');
  });

  it('a picture', () => {
    expect(typedIn('See ![the mill](https://x.test/m_1.png "At dusk") here.')).toBe('See ![the mill](https://x.test/m_1.png "At dusk") here.Q');
  });

  it('ticks', () => {
    expect(typedIn('- [ ] do\n- [x] done\n\nAfter.')).toBe('- [ ] do\n- [x] done\n\nAfter.Q');
  });
});
