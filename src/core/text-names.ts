/**
 * The names a text uses again and again that no element has: what the writing room's Potentials says of
 * the open story. Counting, no word list and no guess at what a name is: only what the text itself shows.
 *
 * A name here is a run of capitalised words whose own word stands inside sentences (never only at their
 * start), is never written small in the same text, takes no article, and stands on its own at least twice
 * (before punctuation, an 's or a plain verb), written three times or more. That is what tells "Margot"
 * from "Syracusan", "Country Bosses" and the first word of a sentence. A longer form counts for the
 * shorter ("Empress Laseen" for "Laseen").
 *
 * Measured before it was built: twenty novels, 4,000 words of each, 101 names, about five of them wrong.
 * A text that writes every noun with a capital (German) would answer with its nouns, so above
 * {@link MOST_CAPITALS} of the words inside its sentences it answers nothing; a script without capitals
 * answers nothing by itself.
 *
 * Linear in the text: one walk, no pattern that can start over.
 */
import { markdownLinkSpans } from '@onlyworlds/sdk';

export interface TextName {
  /** As the text writes it, without its 's. */
  name: string;
  /** How often it is written, longer forms included. */
  count: number;
}

/** Written fewer times than this, a name is not said. */
export const LEAST_USES = 3;
/** The share of capitalised words inside sentences above which capitals say nothing (novels: 2 to 9 in 100, German 18 and more). */
export const MOST_CAPITALS = 0.12;
/** Below this many words inside sentences the share is not asked: a few names would pass for a language. */
const SHARE_FROM = 200;
/** A longer text than this (characters) is not read: it is read again after every save, and a novel in one piece costs a tenth of a second. */
const LONGEST_TEXT = 500_000;
/** A run longer than this is no name. */
const LONGEST_RUN = 6;

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));
/** Never a name by themselves, however they are capitalised. */
const COMMON = words('a an and are as at be been but by for from had has have he her hers his how i if in into is it its just me my no nor not now of off on one or our out over she so some that the their them then there these they this those to too under until up was we were what when where which while who whom why will with yes yet you your all any both each few more most other such only own same than very can could should would may might must here after before again once also still never ever every first last next new old either neither perhaps maybe however though although because since during between through about against above below down back even much many another later soon today tonight tomorrow yesterday mr mrs ms miss dr sir lady lord god ok oh ah well come go let look see say said tell yes hello thank thanks please chapter part act scene book volume monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december north south east west');
/** The kinds an element can be: a world's own notes name them with a capital. */
const KINDS = words('character creature species family collective institution location object construct ability trait title language law event narrative phenomenon relation map pin marker zone');
const ARTICLE = words('a an the this that these those some every each no any another my your his her its our their one two three four five six seven eight nine ten first second third');
const VERB = words('was is had has said says will would could did does went came looked asked answered cried and who whose');
/** May stand inside a name between two capitalised words. */
const JOINER = words('of the von van de du la le del al el da di der den');
/** A full stop after one of these ends no sentence. */
const SHORTENED = words('mr mrs ms dr st prof capt col gen lt rev hon esq');

const WORD = /\p{L}(?:[\p{L}\p{M}\p{N}]|['’-](?=\p{L}))*/gu;
const POSSESSIVE = /['’]s?$/;
const CONTRACTION = /['’](?:d|ll|ve|re|m|t)$/i;

const small = (word: string): string => word.toLowerCase();
const capital = (word: string): boolean => {
  const c = String.fromCodePoint(word.codePointAt(0)!);
  return c.toLowerCase() !== c && c.toUpperCase() === c;
};
const wordsOf = (text: string): string[] => text.match(WORD) ?? [];
const fold = (name: string): string => small(name).replace(/’/g, '\'').trim();

interface Token { text: string; base: string; low: string; start: number; end: number; capital: boolean }
interface Sentence { text: string; tokens: Token[]; heading: boolean }

/** The story's prose: what a link already names is named, so an element link goes, whole; a web link leaves its label. */
function proseOf(story: string): string {
  let out = '';
  let at = 0;
  for (const l of markdownLinkSpans(story)) {
    out += story.slice(at, l.start);
    out += /^ow:/i.test(story.slice(l.destStart, l.destStart + 3)) ? 'it' : story.slice(l.labelStart, l.labelEnd);
    at = l.end;
  }
  return (out + story.slice(at)).replace(/https?:\/\/\S+/g, ' ').replace(/<[^<>\n]{1,200}>/g, ' ').replace(/`[^`]*`/g, ' ').replace(/\*+|_{2,}|~~|\\/g, '');
}

/** Sentences, a line break inside a paragraph read as a space. */
function sentencesOf(prose: string): Sentence[] {
  const out: Sentence[] = [];
  const add = (text: string, marked: boolean): void => {
    const tokens: Token[] = [];
    for (const m of text.matchAll(WORD)) {
      const base = m[0].replace(POSSESSIVE, '');
      tokens.push({ text: m[0], base, low: small(base), start: m.index, end: m.index + m[0].length, capital: capital(m[0]) });
    }
    if (tokens.length === 0) return;
    const big = tokens.filter(t => t.text.length > 2 && !JOINER.has(t.low));
    out.push({ text, tokens, heading: marked || tokens.length <= 2 || (big.length > 1 && big.every(t => t.capital)) });
  };
  const paragraph = (lines: string[]): void => {
    if (lines.length === 0) return;
    const marked = /^\s*#/.test(lines[0]);
    const text = lines.map(l => l.trim()).join(' ').replace(/^(?:#+|[-*•>+]|\d+[.)])\s*/, '').replace(/\s+/g, ' ');
    let from = 0;
    for (const m of text.matchAll(/[.!?:;]["'”’)\]]* |--+|[—–]/g)) {
      const end = m.index + m[0].length;
      if (m[0][0] === '.' && SHORTENED.has(small(text.slice(text.lastIndexOf(' ', m.index) + 1, m.index)))) continue;
      add(text.slice(from, end), marked);
      from = end;
    }
    add(text.slice(from), marked);
  };
  let lines: string[] = [];
  for (const line of prose.split(/\r?\n/)) {
    const blank = line.trim() === '';
    if (blank || /^\s*(?:#|[-*•>+]\s|\d+[.)]\s)/.test(line)) { paragraph(lines); lines = blank ? [] : [line]; } else lines.push(line);
  }
  paragraph(lines);
  return out;
}

interface Use { all: number; own: number; article: number; alone: number }

/** Every name the text uses {@link LEAST_USES} times or more, whoever they are, most used first. */
export function namesUsedIn(story: string): TextName[] {
  if (story.length > LONGEST_TEXT) return [];
  const sentences = sentencesOf(proseOf(story));
  const written = new Set<string>();
  const inside = new Map<string, number>();
  let within = 0;
  let raised = 0;
  for (const s of sentences) {
    s.tokens.forEach((t, k) => {
      if (k > 0) { within++; if (t.capital) raised++; }
      if (!t.capital) { written.add(t.low); return; }
      if (k > 0 && !s.heading && !'"\'“‘('.includes(s.text[t.start - 1])) inside.set(t.low, (inside.get(t.low) ?? 0) + 1);
    });
  }
  if (within >= SHARE_FROM && raised / within > MOST_CAPITALS) return [];

  const named = (t: Token): boolean => {
    const rest = t.base.replace(/^(?:Mc|Mac|[OD]['’])/, '').slice(1);
    return [...t.base].length >= 3 && !COMMON.has(t.low) && !KINDS.has(t.low) && !written.has(t.low)
      && (inside.get(t.low) ?? 0) >= 2 && rest === small(rest) && !CONTRACTION.test(t.base);
  };
  const uses = new Map<string, Use>();
  for (const s of sentences) {
    if (s.heading) continue;
    const { tokens, text } = s;
    for (let k = 0; k < tokens.length;) {
      if (!tokens[k].capital) { k++; continue; }
      let end = k;
      while (end + 1 < tokens.length && text.slice(tokens[end].end, tokens[end + 1].start) === ' ' && tokens[end].text === tokens[end].base) {
        if (tokens[end + 1].capital) end++;
        else if (JOINER.has(tokens[end + 1].low) && tokens[end + 2]?.capital) end += 2;
        else break;
      }
      let first = k;
      while (first <= end && (COMMON.has(tokens[first].low) || !tokens[first].capital)) first++;
      if (first === 0 && end > 0 && written.has(tokens[0].low)) first = 1;
      while (first <= end && !tokens[first].capital) first++;
      k = end + 1;
      if (first > end || end - first >= LONGEST_RUN) continue;
      const run = tokens.slice(first, end + 1);
      const after = text.slice(tokens[end].end);
      if (!run.some(named)) continue;
      const name = text.slice(run[0].start, tokens[end].end).replace(POSSESSIVE, '');
      const u = uses.get(name) ?? { all: 0, own: 0, article: 0, alone: 0 };
      u.all++;
      u.own++;
      if (first > 0 && ARTICLE.has(tokens[first - 1].low)) u.article++;
      const next = after.trimStart();
      if (tokens[end].text !== tokens[end].base || next === '' || '.,;:!?)"”’\u2014\u2013-'.includes(next[0]) || VERB.has(tokens[end + 1]?.text ?? '')) u.alone++;
      uses.set(name, u);
    }
  }

  // A longer form is the shorter one's: the shortest name first, then every run of words inside the longer.
  const names = [...uses.keys()].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const kept = new Set<string>();
  for (const name of names) {
    const parts = name.split(' ');
    let short: string | null = null;
    for (let n = 1; n < parts.length && !short; n++) {
      for (let i = 0; i + n <= parts.length && !short; i++) {
        const piece = parts.slice(i, i + n).join(' ');
        if (kept.has(piece)) short = piece;
      }
    }
    if (short) uses.get(short)!.all += uses.get(name)!.all;
    else kept.add(name);
  }
  const out: TextName[] = [];
  for (const name of kept) {
    const u = uses.get(name)!;
    if (u.all >= LEAST_USES && u.own >= 2 && u.article * 3 <= u.own && u.alone >= 2) out.push({ name, count: u.all });
  }
  return out.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}

/** What the world's elements are called: their names whole, and the words in them. */
export interface TakenNames { whole: ReadonlySet<string>; parts: ReadonlySet<string> }

export function takenNames(names: Iterable<string>): TakenNames {
  const whole = new Set<string>();
  const parts = new Set<string>();
  for (const n of names) {
    const f = fold(n);
    whole.add(f);
    whole.add(f.replace(/^the /, ''));
    for (const w of wordsOf(f)) parts.add(w);
  }
  return { whole, parts };
}

/** How a name sent away is kept among a narrative's dismissed suggestions, beside the element ids there. */
export function dismissedNameKey(name: string): string {
  return `name:${fold(name)}`;
}

/** Does no element answer to this name: neither whole nor piece by piece (a first name whose bearer has a page). */
export function isUntaken(name: string, taken: TakenNames): boolean {
  const f = fold(name);
  return !taken.whole.has(f) && !wordsOf(f).every(w => taken.parts.has(w) || JOINER.has(w));
}
