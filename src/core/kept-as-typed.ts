/**
 * What the writing room's editor has no form for stands in it as it was typed (`story-reader.ts` finds it) and is
 * written back as it stands. Here is how it is held in the editor's own document, for every reader of one.
 *
 * Both are nodes an Atlas before 1.162.1 knows, since an editor that meets a node it does not know opens the whole
 * text empty:
 *   - **a block** (a table, a comment, a link's definition, ...) is a code block whose language no fence can name;
 *   - **a picture** in a line is a chip with no id, whose label is the picture as typed.
 */

/** A fence's language is trimmed, so none starts with a space. */
export const AS_TYPED = ' as typed';
/** The chip type of a picture; no element type is called so. */
export const PICTURE = 'picture';

interface DocNode { type?: unknown; attrs?: Record<string, unknown> | null; text?: unknown; content?: unknown }

/** A block kept as typed; a live node, whose type is an object, is asked by its name. */
export const isKeptBlock = (type: unknown, attrs: Record<string, unknown> | null | undefined): boolean =>
  type === 'codeBlock' && attrs?.language === AS_TYPED;

/** A chip that holds a picture as typed. */
export const isPicture = (attrs: Record<string, unknown> | null | undefined): boolean =>
  attrs?.type === PICTURE && !attrs.id && typeof attrs.label === 'string';

/** A picture's alt text: what stands between `![` and its own `]`, an escaped mark as that mark. */
export function pictureAlt(source: string): string {
  let depth = 0;
  for (let i = 1; i < source.length; i++) {
    if (source[i] === '\\') i++;
    else if (source[i] === '[') depth++;
    else if (source[i] === ']' && --depth === 0) return source.slice(2, i).replace(/\\([!-/:-@[-`{-~])/g, '$1');
  }
  return source;
}

/** Where the blocks a document keeps as typed stand in its story, in order, up to one that isn't there. */
export function keptSpans(story: string, doc: unknown): Array<[number, number]> {
  const content = (doc as DocNode | null | undefined)?.content;
  const out: Array<[number, number]> = [];
  let at = 0;
  for (const node of Array.isArray(content) ? (content as DocNode[]) : []) {
    if (!isKeptBlock(node?.type, node?.attrs)) continue;
    const text = (Array.isArray(node.content) ? (node.content as DocNode[]) : []).map(n => (typeof n.text === 'string' ? n.text : '')).join('');
    if (!text) continue;
    const from = story.indexOf(text, at);
    if (from < 0) break;
    at = from + text.length;
    out.push([from, at]);
  }
  return out;
}
