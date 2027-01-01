/**
 * What an Event has gained since a story was made of it (Atlas 1.174.0), pure: the note beside the story (`told.ts`,
 * TOLD_FIELD) says how much of the Event's text was taken over, and what stands in the Event after exactly that, from a
 * line of its own on, is new. Where the text was changed further up, or only its last line went on, nobody can tell what
 * is new, and nothing is said.
 */
import { markdownToPlainText } from '../middle/writing-word-count';
import { excerpt } from './excerpt';
import { hasTold, printOf, takenOver, TOLD_FIELD, wordsAlone } from './told';
import type { Element } from './types';

/** How much of the new text is shown before it is added. */
export const SINCE_SHOWN = 300;

/** The note beside a story: its Event, and how much of the Event's text the story was made of. */
export interface ToldNote { event: string; length: number; print: string }

export interface ToldSince {
  /** The new paragraphs the story lacks, as the Event has them. */
  added: string;
  /** Their beginning, as it is read. */
  words: string;
  /** The Event's whole text, for the note once this was added or left. */
  took: { length: number; print: string };
}

/** The note as Atlas writes it; null for none and for any other shape. */
export function toldNoteOf(story: Element): ToldNote | null {
  const note = (story as unknown as Record<string, unknown>)[TOLD_FIELD];
  if (!note || typeof note !== 'object') return null;
  const { event, length, print } = note as Record<string, unknown>;
  return typeof event === 'string' && typeof print === 'string' && Number.isSafeInteger(length) && (length as number) > 0
    ? { event, length: length as number, print } : null;
}

const BREAK = /\r\n|\r|\n/;
/** The lines of a text that came after what was taken over, as they stand in it; null where that can't be told. */
export function gainedSince(text: string, note: Pick<ToldNote, 'length' | 'print'>): string | null {
  const words = wordsAlone(text);
  const { length } = note;
  if (words.length <= length || printOf(words, length) !== note.print) return null;
  // Taken over with its last line's end, or that line goes on: what was put to it is not told apart.
  const ended = words[length - 1] === '\n' || (words[length - 1] === '\r' && words[length] !== '\n');
  const fresh = words.slice(length).split(BREAK).length - (ended ? 0 : 1);
  // Counted from the end in the text itself: a link holds no line's end, whatever its address.
  const gained = fresh > 0 ? text.split(BREAK).slice(-fresh).join('\n') : '';
  return gained.trim() ? gained.replace(/^(?:[ \t]*\n)+/, '').trimEnd() : null;
}

const paragraphsOf = (text: string): string[] => text.split(/\n(?:[ \t]*\n)+/).filter(p => p.trim());
/** The lines of a text as they are read, each between two line ends: a mark, a link's address and an escape are no words. */
function linesRead(text: string): string {
  const lines = paragraphsOf(text.replace(/\r\n?/g, '\n')).flatMap(p => {
    const read = (s: string): string[] => s.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const words = read(markdownToPlainText(p, true));
    // A rule or a picture has no words: it is itself.
    return words.length > 0 ? words : read(p);
  });
  return `\n${lines.join('\n')}\n`;
}

/** What `event` has gained that `story`, the text as it stands, lacks; null where there is nothing to say. */
export function toldSince(note: ToldNote | null, event: Element | undefined, story: string, kept: (id: string) => boolean): ToldSince | null {
  if (!note || event?.id !== note.event || event.type !== 'event' || !hasTold(event, kept)) return null;
  const text = event.description as string;
  const gained = gainedSince(text, note);
  if (gained === null) return null;
  const there = linesRead(story);
  const all = paragraphsOf(gained);
  const lacking = all.filter(p => !there.includes(linesRead(p)));
  // Whole as it stands where the story has none of it: an empty line can be a part of it, in code.
  const added = lacking.length === all.length ? gained : lacking.join('\n\n');
  const words = excerpt(added, SINCE_SHOWN);
  return words ? { added, words, took: takenOver(text) } : null;
}
