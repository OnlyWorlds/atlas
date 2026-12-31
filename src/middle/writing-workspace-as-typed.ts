/**
 * The editor's own kit: StarterKit, whose code block also shows a block kept as typed (`core/kept-as-typed.ts`), a
 * table or a comment the editor has no form for. It is typed in and deleted as any text; the line that says what it is
 * is the style sheet's (`.atlas-as-typed`).
 */
import type { AnyExtension, Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { AS_TYPED, isKeptBlock } from '../core/kept-as-typed';

const CLASS = 'atlas-as-typed';

interface ListToken { type: string; tokens?: ListToken[]; items?: ListToken[] }
interface Attribute { parseHTML?: (el: HTMLElement) => unknown }

const withKept = (codeBlock: AnyExtension): AnyExtension => (codeBlock as AnyExtension & { extend(config: object): AnyExtension }).extend({
  addAttributes(this: { parent?: () => Record<string, Attribute> }) {
    const own = this.parent?.() ?? {};
    // A kept block cut and put back is one still.
    return { ...own, language: { ...own.language, parseHTML: (el: HTMLElement) => (el.classList.contains(CLASS) ? AS_TYPED : own.language?.parseHTML?.(el) ?? null) } };
  },
  renderHTML(this: { parent?: (props: unknown) => unknown }, props: { node: { attrs: Record<string, unknown> } }) {
    return isKeptBlock('codeBlock', props.node.attrs) ? ['pre', { class: CLASS }, ['code', 0]] : this.parent?.(props);
  },
  addKeyboardShortcuts(this: { editor: Editor; parent?: () => Record<string, (props: { editor: Editor }) => boolean> }) {
    const own = this.parent?.() ?? {};
    return {
      ...own,
      // At its first letter there is nothing before it to take out; the block would turn into a paragraph, its marks escaped.
      Backspace: (props: { editor: Editor }) => {
        const { empty, $anchor } = props.editor.state.selection;
        const kept = empty && isKeptBlock($anchor.parent.type.name, $anchor.parent.attrs);
        if (kept && $anchor.parentOffset === 0 && $anchor.parent.content.size > 0) return true;
        return own.Backspace?.(props) ?? false;
      },
    };
  },
});

/**
 * A numbered list is read by `marked`, as a list of bullets is. The kit's own reading of one takes the white space off the
 * first line under a point and not off the next, so of two points side by side there the second came under the first.
 * What a point says is a paragraph to it: of `marked`'s own piece of text it takes the letters and leaves what is bold.
 */
const withOwnIndent = (list: AnyExtension): AnyExtension => {
  const own = (list as unknown as { config: { parseMarkdown(token: ListToken, helpers: unknown): unknown } }).config;
  const asParagraph = (t: ListToken): ListToken => (t.type === 'text' && t.tokens ? { ...t, type: 'paragraph' } : t);
  return (list as AnyExtension & { extend(config: object): AnyExtension }).extend({
    markdownTokenizer: null,
    parseMarkdown: (token: ListToken, helpers: unknown) =>
      own.parseMarkdown({ ...token, items: token.items?.map(item => ({ ...item, tokens: item.tokens?.map(asParagraph) })) }, helpers),
  });
};

export const EditorKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map(e => (e.name === 'codeBlock' ? withKept(e) : e.name === 'orderedList' ? withOwnIndent(e) : e));
  },
});
