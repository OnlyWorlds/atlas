/**
 * Which blocks of a story stand in the editor as typed: those that would lose something if they were read by the
 * editor's reader and written by its writer (`story-reader.ts` does both and asks here). By what is lost, not by a list
 * of what Markdown has, so it holds for what nobody thought of. Compared are words, numbers, addresses, ticks and code;
 * a sign the writer writes its own way (`* a` as `- a`, `<br>` as a line's end) is no loss.
 */

/** A piece of a story as the Markdown reader hands it over. */
export interface StoryToken {
  type: string;
  raw?: string;
  text?: string;
  href?: string;
  ordered?: boolean;
  tokens?: StoryToken[];
  items?: StoryToken[];
}

/** What the editor's document has a form for. */
const HAS_FORM = new Set([
  'paragraph', 'text', 'heading', 'blockquote', 'list', 'list_item', 'code', 'hr', 'space', 'html',
  'br', 'strong', 'em', 'del', 'codespan', 'link', 'image', 'escape',
]);
/** The chip that holds a picture carries none of these. */
const MARKS = new Set(['strong', 'em', 'del', 'link']);

/** HTML the editor reads as a form of its own, where it stands with nothing else in it: `<br>`, `<b>…</b>`. */
const OWN_TAG = /<(\/?)(b|strong|i|em|s|del|strike|code|p|h[1-6]|ul|ol|li|blockquote|pre|br|hr)\s*(\/?)>/gi;
const OWN_LINK = /<a\s+href="([^"<>]*)"\s*>([^<]*)<\/a>/gi;

/** The start of a line that lists: its quote marks, bullets and numbers. The numbers are asked by `numbersRunOn`. */
const LIST_START = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)](?=[ \t]|$))+/gm;

/** One word, number or part of an address (anything but white space and ASCII's marks), or a tick. */
const WORD = /\[[ xX]\]|[^\s!-/:-@[-`{-~]+/g;

/** An address where it stands in a text, up to a mark that may be Markdown's own. */
const ADDRESS = /\b[a-z][a-z\d+.-]{0,20}:\/\/[^\s<>()[\]"'|`\\*]*[^\s<>()[\]"'|`\\*_~.,;:!?]/gi;

const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' };
const decoded = (text: string): string => (text.includes('&') ? text.replace(/&(?:lt|gt|quot|amp|nbsp);/g, e => ENTITIES[e]) : text);

/** HTML as the words it says: the tags the editor has a form for taken out, each one that is opened being closed. */
function withoutOwnTags(text: string): string {
  if (!text.includes('<')) return text;
  const open = new Map<string, number>();
  for (const [, slash, name] of text.matchAll(OWN_TAG)) open.set(name.toLowerCase(), (open.get(name.toLowerCase()) ?? 0) + (slash ? -1 : 1));
  return text
    .replace(OWN_LINK, ' $2 $1 ')
    .replace(OWN_TAG, (tag, _slash, name: string) => (/^[bh]r$/i.test(name) || open.get(name.toLowerCase()) === 0 ? ' ' : tag));
}

/** Every one of `wanted` stands in `there`, in that order. */
function allIn(wanted: Iterator<string>, there: Iterator<string>): boolean {
  for (let w = wanted.next(); !w.done; w = wanted.next()) {
    let t = there.next();
    while (!t.done && t.value !== w.value) t = there.next();
    if (t.done) return false;
  }
  return true;
}

function* wordsOf(text: string): Generator<string> {
  for (const [word] of text.matchAll(WORD)) yield word.toLowerCase();
}

const unescaped = (text: string): string => text.replace(/\\([!-/:-@[-`{-~])/g, '$1');

/** Links whose words are their own address, without the words: the writer escapes a `_` there, and the address stands beside it. */
const bareLinks = (text: string): string =>
  text.replace(/\[([^[\]]+)\]\((?=<?([^\s<>]*))/g, (all, words: string, address: string) => (address.startsWith(unescaped(words)) ? '[](' : all));

/** Every address in `said` stands in `written` as it was typed, in that order: one written as text gains the writer's escapes. */
function addressesIn(typed: string, there: string): boolean {
  const [said, written] = [bareLinks(typed), bareLinks(there)];
  let at = 0;
  for (const [address] of said.matchAll(ADDRESS)) {
    const from = written.indexOf(address, at);
    if (from < 0) return false;
    at = from + address.length;
  }
  return true;
}

/** Its links' addresses and its code, as they are read. */
function* heldBy(tokens: readonly StoryToken[]): Generator<string> {
  for (const t of tokens) {
    if (t.type === 'link') yield (t.href ?? '').toLowerCase();
    if (t.type === 'code') yield (t.text ?? '').replace(/\s+/g, '');
    yield* heldBy(t.tokens ?? []);
    yield* heldBy(t.items ?? []);
  }
}

/** The writer counts a list on from its first number; a list that says 1 (or 0) at each point asks for that. */
function numbersRunOn(list: StoryToken): boolean {
  const numbers = (list.items ?? []).map(item => /^\s*(\d+)[.)]/.exec(item.raw ?? '')?.[1]).filter(n => n !== undefined);
  if (numbers.length > 1 && numbers.every(n => n === numbers[0]) && Number(numbers[0]) < 2) return true;
  const first = Number(numbers[0]);
  return numbers.every((n, i) => n === String(first + i)) && first !== 0;
}

/** What a block holds: something the editor has no form for, a numbered list, a link or code. */
export interface Found { formless: boolean; numbered: boolean; held: boolean }

export function lookAt(token: StoryToken): Found {
  const found: Found = { formless: false, numbered: false, held: false };
  look(token, false, found);
  return found;
}

function look(token: StoryToken, marked: boolean, found: Found): void {
  if (!HAS_FORM.has(token.type) || (marked && token.type === 'image') || (token.type === 'html' && token.raw?.includes('<!--'))) found.formless = true;
  if (token.type === 'link' || token.type === 'code') found.held = true;
  if (token.type === 'list' && token.ordered) {
    found.numbered = true;
    if (!numbersRunOn(token)) found.formless = true;
  }
  const inside = marked || MARKS.has(token.type);
  for (const t of token.tokens ?? []) if (!found.formless) look(t, inside, found);
  for (const t of token.items ?? []) if (!found.formless) look(t, inside, found);
}

/**
 * True where `written`, the block as the editor would write it, lacks something of the block as typed (`token.raw`),
 * `found` being what it holds. `read` reads what would be written once more: a link or a piece of code has to come out of it again.
 */
export function losesSomething(token: StoryToken, found: Found, written: string, read: (markdown: string) => StoryToken[]): boolean {
  const typed = (token.raw ?? '').trimEnd();
  if (typed === written) return false;
  const said = withoutOwnTags(decoded(found.numbered ? typed.replace(LIST_START, ' ') : typed));
  const there = decoded(written);
  if (!allIn(wordsOf(said), wordsOf(there)) || !addressesIn(said, there)) return true;
  return found.held && !allIn(heldBy([token]), heldBy(read(written)));
}
