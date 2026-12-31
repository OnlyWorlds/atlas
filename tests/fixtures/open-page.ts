/**
 * A page's text open in the real editor, saved as the room saves it (`src/middle/share-room.ts`), while somebody else
 * may change the page: what the tests of a page two people write have in common.
 */
import { mountWorkspaceEditor, type WorkspaceEditorHandle } from '../../src/middle/writing-workspace-editor';
import { caretPlace, putCaret, type CaretPlace } from '../../src/middle/prose-caret';
import { takeEdits, writtenBy } from '../../src/middle/prose-take';
import { learnWritten, leftAs, meetPage, nowFrom, openText, withOpen, type OpenText } from '../../src/middle/share-open-text';
import { compilePageStory, type PageBlock } from '../../src/core/sharing';
import type { Element } from '../../src/core/types';

export class OpenPage {
  private handle!: WorkspaceEditorHandle;
  private at: OpenText;
  /** What the file says. */
  story: string;
  /** How often the editor was drawn anew. */
  redrawn = 0;
  /** Where the caret was before the last of these, and where it is after it. */
  caret: [CaretPlace, CaretPlace] | null = null;

  constructor(text: string) {
    this.story = text;
    this.mount(text);
    this.at = openText(this.page(), [{ id: 'p', kind: 'prose', markdown: text } as PageBlock], 'p');
    this.learn(text);
  }

  private page(): Element { return { id: 'pg', type: 'narrative', subtype: 'page', name: 'P', story: this.story } as unknown as Element; }
  private mount(text: string, json: unknown = null): void {
    this.handle?.destroy();
    document.body.replaceChildren();
    const target = document.createElement('div');
    document.body.appendChild(target);
    this.handle = mountWorkspaceEditor({ target, initialMarkdown: text, initialJson: json, onUpdate: () => {} } as never);
  }
  private learn(stands: string): void { learnWritten(this.at, stands, this.says(), md => writtenBy(this.editor, md)); }

  get editor(): WorkspaceEditorHandle['editor'] { return this.handle.editor; }
  /** What the editor says. */
  says(): string { return this.handle.getMarkdown(); }
  close(): void { this.handle.destroy(); }

  /** Where the first `words` stand in the editor; -1: nowhere. */
  find(words: string): number {
    let pos = -1;
    this.editor.state.doc.descendants((node, p) => { const i = node.isText ? node.text!.indexOf(words) : -1; if (pos < 0 && i >= 0) pos = p + i; });
    return pos;
  }
  /** The caret right after the first `words`. */
  caretAfter(words: string): this {
    const pos = this.find(words);
    if (pos < 0) throw new Error(`no "${words}" in ${this.says()}`);
    this.editor.commands.setTextSelection(pos + words.length);
    return this;
  }
  /** Letters typed where the caret is. */
  type(letters: string): this { this.editor.view.dispatch(this.editor.state.tr.insertText(letters)); return this; }
  typeAfter(words: string, letters: string): this { return this.caretAfter(words).type(letters); }
  /** The first `words`, typed over. */
  replace(words: string, letters: string): this {
    const pos = this.find(words);
    if (pos < 0) throw new Error(`no "${words}" in ${this.says()}`);
    this.editor.view.dispatch(this.editor.state.tr.insertText(letters, pos, pos + words.length));
    return this;
  }
  enter(): this {
    // In a point that begins with a list or a heading the editor's own command throws, and nothing is parted.
    try { if (!this.editor.commands.splitListItem('listItem')) this.editor.commands.splitBlock(); } catch (err) { if (!/invalid content/.test(String(err))) throw err; }
    return this;
  }

  /** Somebody else's page comes down. */
  theyWrite(story: string): this { this.story = story; return this; }
  /**
   * The page is left, and the write of it is refused after the file was `read`; somebody else's `story` comes down, and
   * one comes back: the text is open again and meets the page. Whether both are said to be there then.
   */
  leaveAndComeBack(read: string, story: string): boolean {
    const [left, typed] = [leftAs(this.at), this.says()];
    this.story = read;
    // The write that fails puts the two together, with no editor to take what is theirs.
    const lost = leftAs(left);
    const met = meetPage(lost, this.page(), typed, []);
    if (met.merged) nowFrom(lost, met);
    this.story = story;
    this.at = left;
    const json = this.editor.getJSON();
    this.handle.destroy();
    this.mount(typed, json);
    return this.save();
  }
  /** A save of the open text; whether both texts are said to be there. */
  save(): boolean {
    const met = meetPage(this.at, this.page(), this.says(), []);
    if (met.merged) {
      nowFrom(this.at, met);
      if (met.merged.edits.length > 0 && !takeEdits(this.editor, met.merged.edits, met.text)) {
        this.redrawn++;
        const was = caretPlace(this.editor);
        this.mount(met.text);
        putCaret(this.editor, was);
        this.caret = [was, caretPlace(this.editor)];
      }
    }
    this.learn(met.text);
    const blocks = withOpen(this.at, met.base, met.text, null);
    this.story = compilePageStory(blocks, () => null);
    this.at.bases = [{ story: this.story, blocks }];
    return !!met.merged?.both;
  }
}
