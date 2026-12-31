/**
 * Markdown load helper — converts standard link marks pointing at `ow://`
 * URLs into elementChip nodes after `@tiptap/markdown` has parsed the
 * markdown. This is the inverse of `serializeDocToMarkdown` (convention #48).
 *
 * Why this exists: the Markdown extension parses `[Drizzle](ow://character/uuid)`
 * into a text node with a `link` mark whose `href` is the OW URL. The editor
 * doesn't know that's a chip — it would render as a plain link. We walk the
 * parsed JSON once and convert any matching link marks into proper chip nodes.
 */

import type { JSONContent } from '@tiptap/core';
import { readOwHref, type OwHrefLink } from '@onlyworlds/sdk';
import { PICTURE } from '../core/kept-as-typed';
import { isChipLink } from '../core/ow-links';

export function convertLinkMarksToChips(doc: JSONContent): JSONContent {
  return walk(doc);
}

function walk(node: JSONContent): JSONContent {
  if (!node) return node;
  if (Array.isArray(node.content)) {
    const newContent: JSONContent[] = [];
    for (const child of node.content) {
      // A text node whose link mark is a chip address (an element in this
      // world, no moment and no lens) becomes an elementChip node, its id
      // kept as written (Atlas never re-spells an id; the chip resolves it as
      // written, then lowercase). A link with a moment or a lens stays a link
      // mark, its href kept as written.
      const linkMark = child.type === 'text' && Array.isArray(child.marks)
        ? child.marks.find(m => m.type === 'link')
        : undefined;
      const link = linkMark ? chipLinkOf(linkMark.attrs?.href) : null;
      if (link && Array.isArray(child.marks)) {
        newContent.push({
          type: 'elementChip',
          attrs: {
            id: link.idAsWritten,
            type: link.type,
            label: child.text ?? '',
          },
          // Carry over any other marks (bold/italic) onto the chip so
          // styling round-trips.
          marks: child.marks.filter(m => m.type !== 'link'),
        });
        continue;
      }
      newContent.push(walk(child));
    }
    return { ...node, content: newContent };
  }
  return node;
}

const HOLDS_BLOCKS = new Set(['doc', 'blockquote', 'listItem']);
const isPicture = (node: JSONContent): boolean => node.type === 'elementChip' && node.attrs?.type === PICTURE;
const IN_A_LINE = new Set(['text', 'elementChip', 'hardBreak']);

/**
 * A document in the order the editor asks for, or a key pressed near the fault throws and does nothing: a picture alone
 * on its line stands in a paragraph, and a point begins with one, an empty one where it was typed with a list, code or a
 * quote first, as an empty quote does. For what the reader makes of a story, and for a rich text saved before 1.164.0.
 */
export function inOrder(node: JSONContent): JSONContent {
  // Another tool's rich text, or a damaged one: what is no node is left to the editor.
  if (!node || typeof node !== 'object' || (node.content && !Array.isArray(node.content)) || node.content?.some(child => !child || typeof child !== 'object')) return node;
  if (!HOLDS_BLOCKS.has(node.type ?? '')) return node.content ? { ...node, content: node.content.map(inOrder) } : node;
  const content: JSONContent[] = [];
  let line: JSONContent[] | null = null;
  for (const child of node.content ?? []) {
    if (!IN_A_LINE.has(child.type ?? '')) { line = null; content.push(inOrder(child)); continue; }
    // Two pictures side by side stood on a line each: on one, white space is between them.
    if (!line || (isPicture(child) && isPicture(line[line.length - 1]))) content.push({ type: 'paragraph', content: line = [] });
    line.push(child);
  }
  if (node.type === 'listItem' ? content[0]?.type !== 'paragraph' : content.length === 0) content.unshift({ type: 'paragraph' });
  return { ...node, content };
}

function chipLinkOf(href: unknown): OwHrefLink | null {
  const link = readOwHref(href);
  return link && isChipLink(link) ? link : null;
}
