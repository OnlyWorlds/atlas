/**
 * The editor's own kit: StarterKit, whose code block also shows a block kept as typed (`core/kept-as-typed.ts`), a
 * table or a comment the editor has no form for. It is typed in and deleted as any text; the line that says what it is
 * is the style sheet's (`.atlas-as-typed`).
 */
import { Extension, isMacOS, type AnyExtension, type Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { AS_TYPED, isKeptBlock } from '../core/kept-as-typed';

const CLASS = 'atlas-as-typed';

interface ListToken { type: string; tokens?: ListToken[]; items?: ListToken[] }
interface Attribute { parseHTML?: (el: HTMLElement) => unknown }

/**
 * Code holds letters alone, so a paragraph drawn into it would lose its links, its pictures and what is bold in it. Where
 * it has any, the caret steps over the edge and nothing is joined; plain words join it as in any editor.
 */
function staysApart(editor: Editor, way: -1 | 1): boolean {
  const { state, view } = editor;
  const { empty, $from } = state.selection;
  if (!empty || $from.depth === 0 || !$from.parent.isTextblock || $from.parentOffset !== (way < 0 ? 0 : $from.parent.content.size)) return false;
  // The first thing in a point or a quote goes out of it, and joins nothing.
  if (way < 0 && $from.index($from.depth - 1) === 0) return false;
  const next = Selection.findFrom(state.doc.resolve(way < 0 ? $from.before() : $from.after()), way, true);
  if (!next) return false;
  // A rule between the two is what the key is for.
  let ruled = false;
  const [from, to] = way < 0 ? [next.to, $from.before()] : [$from.after(), next.from];
  state.doc.nodesBetween(from, to, (node, pos) => { if (node.isBlock && node.isLeaf && pos >= from && pos < to) ruled = true; });
  if (ruled) return false;
  const beside = next.$from.parent;
  const [first, second] = way < 0 ? [beside, $from.parent] : [$from.parent, beside];
  if (first.type.name !== 'codeBlock' || second.type.name === 'codeBlock') return false;
  let plain = true;
  second.forEach(node => { if (!node.isText || node.marks.length > 0) plain = false; });
  if (plain) return false;
  view.dispatch(state.tr.setSelection(next).scrollIntoView());
  return true;
}

const withKept = (codeBlock: AnyExtension): AnyExtension => (codeBlock as AnyExtension & { extend(config: object): AnyExtension }).extend({
  addAttributes(this: { parent?: () => Record<string, Attribute> }) {
    const own = this.parent?.() ?? {};
    // A kept block cut and put back is one still.
    return { ...own, language: { ...own.language, parseHTML: (el: HTMLElement) => (el.classList.contains(CLASS) ? AS_TYPED : own.language?.parseHTML?.(el) ?? null) } };
  },
  renderHTML(this: { parent?: (props: unknown) => unknown }, props: { node: { attrs: Record<string, unknown> } }) {
    return isKeptBlock('codeBlock', props.node.attrs) ? ['pre', { class: CLASS }, ['code', 0]] : this.parent?.(props);
  },
});

/**
 * A numbered list is read by `marked`, as a list of bullets is. The kit's own reading of one takes the white space off the
 * first line under a point and not off the next, so of two points side by side there the second came under the first.
 * What a point says is a paragraph to it: of `marked`'s own piece of text it takes the letters and leaves what is bold.
 */
/** Asked before every other key's meaning: a list has a Backspace of its own, which joins too. */
const Edges = Extension.create({
  name: 'atlasEdges',
  priority: 1000,
  addKeyboardShortcuts() {
    const back = ({ editor }: { editor: Editor }): boolean => {
      const { empty, $anchor } = editor.state.selection;
      const kept = empty && isKeptBlock($anchor.parent.type.name, $anchor.parent.attrs);
      // At its first letter there is nothing before it to take out; the block would turn into a paragraph, its marks escaped.
      return (kept && $anchor.parentOffset === 0 && $anchor.parent.content.size > 0) || staysApart(editor, -1);
    };
    const on = ({ editor }: { editor: Editor }): boolean => staysApart(editor, 1);
    const keys = Object.fromEntries(['', 'Mod-', 'Shift-', 'Alt-', 'Ctrl-', 'Meta-'].flatMap(held => [[`${held}Backspace`, back], [`${held}Delete`, on]]));
    return isMacOS() ? { ...keys, 'Ctrl-h': back, 'Ctrl-Alt-Backspace': back, 'Ctrl-d': on, 'Alt-d': on } : keys;
  },
});

const NUMBERED = /^( {0,3})(\d{1,9}[.)])(?=[ \t]|$)/;

/**
 * The list a text begins with, what stands under a point too near its edge moved in as far as Markdown asks: two in is how
 * many write it under "1.", and how Atlas wrote code and quotes there before 1.162.1. Null where nothing is moved.
 */
function underItsNumber(src: string): string | null {
  const first = NUMBERED.exec(src);
  if (!first) return null;
  const sign = first[2].slice(-1);
  const lines = src.split('\n');
  let moved = false;
  let empty = false;
  /** How far in the words of the point stand, and how far what is under it is moved; -1 before its first line. */
  let [base, words, by] = [0, 0, -1];
  let n = 0;
  for (; n < lines.length; n++) {
    const line = lines[n];
    if (!line.trim()) { empty = true; continue; }
    const at = line.length - line.trimStart().length;
    const point = NUMBERED.exec(line);
    if (point && (n === 0 || (at < base + 2 && point[2].endsWith(sign)))) [base, words, by] = [at, at + point[2].length + 1, -1];
    else if (line[0] === '\t') by = Math.max(by, 0);
    else if (at >= base + 2) {
      if (by < 0) by = Math.max(0, words - at);
      if (by > 0) { lines[n] = ' '.repeat(by) + line; moved = true; }
    } else if (empty || point || /^(?:[-+*]\s|#{1,6}\s|>|```|~~~|<|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$)/.test(line.trimStart())) break;
    empty = false;
  }
  // Its own lines alone: all that comes after is read once, by whoever asked.
  return moved ? lines.slice(0, n).join('\n') : null;
}

/**
 * A list, what each point says read as a paragraph: `marked` has a point's words as a piece of text and what comes after
 * a list in it as a paragraph, and the two side by side are no document the editor allows.
 */
const withParagraphs = (list: AnyExtension, more: object = {}): AnyExtension => {
  const own = (list as unknown as { config: { parseMarkdown(token: ListToken, helpers: unknown): unknown } }).config;
  const asParagraph = (t: ListToken): ListToken => (t.type === 'text' && t.tokens ? { ...t, type: 'paragraph' } : t);
  // A point typed with a list, code or a quote first begins with an empty paragraph: without one Enter there throws, and "- 1. a" was read as words.
  const begun = (own: ListToken[] = []): ListToken[] => {
    // Words on the line under the sign are the point's own: the line's end before them says nothing.
    const all = own.slice(Math.max(own.findIndex(t => t.type !== 'space'), 0));
    return all.length === 0 || all[0].type === 'paragraph' || all[0].type === 'text' ? all : [{ type: 'paragraph', tokens: [] }, ...all];
  };
  return (list as AnyExtension & { extend(config: object): AnyExtension }).extend({
    ...more,
    parseMarkdown: (token: ListToken, helpers: unknown) =>
      own.parseMarkdown({ ...token, items: token.items?.map(item => ({ ...item, tokens: begun(item.tokens?.map(asParagraph)) })) }, helpers),
  });
};

const withOwnIndent = (list: AnyExtension): AnyExtension => withParagraphs(list, {
  markdownTokenizer: {
    name: 'orderedList',
    level: 'block',
    start: () => -1,
    tokenize: (src: string, _before: unknown, lexer: { blockTokens(text: string): Array<ListToken & { raw: string }> }) => {
      const further = underItsNumber(src);
      const list = further === null ? undefined : lexer.blockTokens(further)[0];
      if (list?.type !== 'list') return undefined;
      // Of the same lines, as they were typed.
      const read = list.raw.split('\n');
      const typed = src.split('\n', read.length);
      // The last of them ends with the list's own last letter, or is the one after it, of which nothing was read.
      typed[read.length - 1] = read[read.length - 1] ? typed[read.length - 1].trimEnd() : '';
      return { ...list, raw: typed.join('\n') };
    },
  },
});

export const EditorKit = StarterKit.extend({
  addExtensions() {
    return [Edges, ...(this.parent?.() ?? [])].map(e => (e.name === 'codeBlock' ? withKept(e) : e.name === 'orderedList' ? withOwnIndent(e) : e.name === 'bulletList' ? withParagraphs(e) : e));
  },
});
