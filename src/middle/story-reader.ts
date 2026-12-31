/**
 * A Markdown story as the writing room's editor opens it: the one reader, for the editor (a scene, a knowledge entry, a
 * page's text) and for the sidecar rule (`story-sidecar.ts`).
 *
 * NOTHING IS TAKEN OUT OF A TEXT THAT THE PERSON DIDN'T TAKE OUT. Each top block is read by the editor's reader and
 * written by its writer; one that would lose something (`story-loss.ts`) stands in the document as typed, a block that
 * holds its source (`core/kept-as-typed.ts`). A picture in a line is a chip that holds it, and a tick is its letters.
 *
 * `@tiptap/markdown` reads a whole text only; its manager's own steps (`createLexer`, `parseToken`, `parseTokens`) are
 * called here one block at a time, which its types call private: `story-kept-as-typed.test.ts` says when that moved.
 */

import { Extension, getSchema, type AnyExtension, type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import type { Schema } from '@tiptap/pm/model';
import { AS_TYPED, PICTURE } from '../core/kept-as-typed';
import { EditorKit } from './writing-workspace-as-typed';
import { ElementChip } from './writing-workspace-element-chip';
import { convertLinkMarksToChips, inOrder } from './writing-workspace-load';
import { serializeDocToMarkdown } from './writing-workspace-markdown';
import { lookAt, losesSomething, type StoryToken } from './story-loss';

/** A block that has been read, or stands as typed (no `nodes`), handed back to the manager, which makes the empty lines between blocks. */
interface ReadBlock extends StoryToken { type: 'atlasRead'; raw: string; nodes: JSONContent[] | null }

interface Lexer { lex(markdown: string): StoryToken[] }
/** The manager's own steps. */
interface Steps {
  activeParseLexer: Lexer | null;
  createLexer(): Lexer;
  parseToken(token: StoryToken, top: boolean): JSONContent | JSONContent[] | null;
  parseTokens(tokens: StoryToken[], top: boolean): JSONContent[];
}

let made: { steps: Steps; schema: Schema } | null = null;

/** Made once: each manager adds its tokenizers to the one `marked`, and a list of them slows every reading after. */
function reader(): { steps: Steps; schema: Schema } {
  if (!made) {
    const editor = [EditorKit, ElementChip] as unknown as AnyExtension[];
    const manager = new MarkdownManager({
      extensions: [
        ...editor,
        Extension.create({ name: 'atlasRead', parseMarkdown: token => { const block = token as unknown as ReadBlock; return block.nodes ?? asTyped(block.raw); } }),
        Extension.create({
          name: 'atlasPicture',
          markdownTokenName: 'image',
          parseMarkdown: token => ({ type: 'elementChip', attrs: { id: null, type: PICTURE, label: token.raw ?? '' } }),
        }),
      ],
    });
    made = { steps: manager as unknown as Steps, schema: getSchema(editor) };
  }
  return made;
}

/** The tick at a list's point as the first letters of its text; the lexer puts it in the point, or in its first paragraph. */
function ticksAsText(token: StoryToken): void {
  const own = token.tokens;
  if (token.type === 'checkbox') [token.type, token.text] = ['text', token.raw];
  else if (token.type === 'list_item' && own?.[0]?.type === 'checkbox') {
    const tick = own.shift()!;
    const line = own[0];
    if ((line?.type === 'text' || line?.type === 'paragraph') && line.tokens) line.tokens.unshift(tick);
    else own.unshift({ type: own.some(t => t.type === 'paragraph') ? 'paragraph' : 'text', raw: tick.raw, text: tick.raw, tokens: [tick] });
  }
  own?.forEach(ticksAsText);
  token.items?.forEach(ticksAsText);
}

const asTyped = (raw: string): JSONContent[] => {
  // The block as typed, without the empty lines after it.
  const last = raw.indexOf('\n', raw.trimEnd().length);
  const text = last < 0 ? raw : raw.slice(0, last);
  return [{ type: 'codeBlock', attrs: { language: AS_TYPED }, content: [{ type: 'text', text }] }];
};

/** One top block as the editor's document holds it, or null where it would lose something there. */
function readBlock(token: StoryToken, steps: Steps, schema: Schema): JSONContent[] | null {
  try {
    ticksAsText(token);
    const found = lookAt(token);
    if (found.formless) return null;
    const parsed = steps.parseToken(token, true);
    const nodes = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    if (nodes.length === 0) return null;
    // Through the editor's schema: as its own document gives it back.
    const json = schema.nodeFromJSON(inOrder(convertLinkMarksToChips({ type: 'doc', content: nodes }))).toJSON() as JSONContent;
    return losesSomething(token, found, serializeDocToMarkdown(json), text => steps.createLexer().lex(text)) ? null : json.content ?? null;
  } catch {
    return null;
  }
}

/** A blank line stands at the end of it. */
const endsApart = (raw: string): boolean => /\n[ \t]*\n[ \t]*$/.test(raw);

/** The story as the editor's document, what the editor can't show standing in it as typed. */
export function readStory(markdown: string): JSONContent {
  const content = readBlocks(markdown);
  // The editor keeps a line to write on after anything but a paragraph; put here, it is no change to undo.
  if (content.length > 0 && content[content.length - 1].type !== 'paragraph') content.push({ type: 'paragraph' });
  return { type: 'doc', content };
}

/** Its blocks alone, as a part of an open text is read (`prose-take.ts`). */
export function readBlocks(markdown: string): JSONContent[] {
  const { steps, schema } = reader();
  const story = markdown.replace(/\r\n|\r/g, '\n');
  const whole = asTyped(story);
  const before = steps.activeParseLexer;
  const lexer = steps.createLexer();
  steps.activeParseLexer = lexer;
  try {
    const read: Array<StoryToken | ReadBlock> = [];
    let end = '';
    const keep = (raw: string): void => {
      const last = read[read.length - 1] as ReadBlock | undefined;
      // Blocks kept as typed with no blank line between them are one.
      if (last?.nodes === null && !endsApart(end)) last.raw += raw;
      else read.push({ type: 'atlasRead', raw, nodes: null });
      end = raw;
    };
    let at = 0;
    for (const token of lexer.lex(story)) {
      const raw = token.raw ?? '';
      const from = story.startsWith(raw, at) ? at : story.indexOf(raw, at);
      if (from < 0) return whole;
      // What the lexer itself passes over (a second definition of a link).
      if (story.slice(at, from).trim()) keep(story.slice(at, from));
      at = from + raw.length;
      if (token.type === 'space') { read.push(token); continue; }
      const nodes = readBlock(token, steps, schema);
      if (nodes) read.push({ type: 'atlasRead', raw, nodes });
      else if (raw.trim()) keep(raw);
    }
    if (story.slice(at).trim()) keep(story.slice(at));
    return steps.parseTokens(read, true);
  } catch {
    // `marked` itself fails on a few (a quote that ends in an empty lettered point).
    return whole;
  } finally {
    steps.activeParseLexer = before;
  }
}
