/**
 * The names a text uses again and again that no element has: what the writing room's Potentials says of
 * the open story. Counting, with lists of common words (English above all) and no list of names: what is one, the text itself shows.
 *
 * A name here is a run of capitalised words whose own word stands inside a sentence at least once (never only at
 * their start), is never written small in the same text, takes no article, and stands on its own at least twice
 * (before punctuation, an 's or a verb), written three times or more. That is what tells "Margot" from "Syracusan",
 * "Country Bosses" and the first word of a sentence. A longer form counts for the shorter ("Empress Laseen" for
 * "Laseen"), once the shorter one is a name by itself.
 *
 * Measured on thirty novels the rule had not seen, 4,000 words of each: 169 names, about nine of them wrong; on 1,000
 * words of each, 68 and two. Four kinds of those were mended afterwards (New York cut to York, Father, Missis, a
 * Count), and not counted on new books again.
 * German writes every noun with a capital and would answer with its nouns, so it is known by its small words and
 * answers nothing, but for a very short text now and then; a script without capitals answers nothing by itself.
 *
 * Linear in the text, whoever wrote it: two walks over its words, and no pattern that can start over.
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
/** The share of capitalised words inside sentences above which capitals say nothing: a text all in Title Case. */
export const MOST_CAPITALS = 0.5;
/** The share of {@link GERMAN} words among the small ones above which a text is German. By 100 words, whole books: 1,342 of 1,343 German pieces are above it, 3 of 3,130 Danish, Norwegian, Swedish and Dutch ones. */
const MOST_GERMAN = 0.12;
/** Below this many words inside sentences the share is not asked: a few names would pass for a language. */
const SHARE_FROM = 200;
/** A longer text than this (characters) is not read: it is read again after every save, and a novel in one piece costs a tenth of a second. */
const LONGEST_TEXT = 500_000;
/** A run longer than this is no name. */
const LONGEST_RUN = 6;

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));
/** Never a name by themselves, however they are capitalised. */
const COMMON = words('a an and are as at be been but by for from had has have he her hers his how i if in into is it its just me my no nor not now of off on one or our out over she so some that the their them then there these they this those to too under until up was we were what when where which while who whom why will with yes yet you your all any both each few more most other such only own same than very can could should would may might must here after before again once also still never ever every first last next new old either neither perhaps maybe however though although because since during between through about against above below down back even much many another later soon today tonight tomorrow yesterday mr mrs ms miss dr sir lady lord god ok oh ah well come go let look see say said tell yes hello thank thanks please chapter part act scene book volume monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december north south east west st missis father mother papa mamma mama dad mom mum count countess monsignor dieu dios christ '
  + 'christmas easter halloween thanksgiving english french german spanish italian latin greek russian dutch arabic hebrew chinese japanese');
/** Common at the start of a sentence, a part of the name inside one: New York, West Egg. */
const PART_OF_NAME = words('new old north south east west great');
/** The kinds an element can be: a world's own notes name them with a capital. */
const KINDS = words('character creature species family collective institution location object construct ability trait title language law event narrative phenomenon relation map pin marker zone');
const ARTICLE = words('a an the this that these those some every each no any another my your his her its our their one two three four five six seven eight nine ten first second third');
const VERB = words('was is had has said says will would could should might must did does went came looked asked answered cried and who whose '
  + 'began bent bit blew broke brought built bought caught chose drank drew drove ate fell felt fought found flew forgot froze gave got grew heard held hid hit hung kept knew laid led left lent let lay lost made meant met paid put ran rang read rode rose sang sat saw sent set shook shut slept slid spoke spent stood stole struck swam swore swung thought threw told took tore understood woke wept won wore wrote '
  + 'asks begins brings calls closes comes cries does falls feels finds follows gets gives goes grabs hears holds keeps knows laughs leans lets lies lifts likes looks loves makes moves needs nods opens picks pulls pushes puts reaches reads runs sees seems shakes shouts shrugs sighs sits sleeps smiles speaks stands stares starts stays steps stops takes talks tells thinks tries turns waits walks wants whispers wonders writes');
/** A plain past tense: what follows a name more often than it follows an adjective. */
const PAST = /^(?!hundred$|sacred$|wicked$|naked$)\p{Ll}+[^e\P{Ll}]ed$/u;
/** Words German can hardly do without and its neighbours don't have: it writes every noun with a capital. */
const GERMAN = words('und das nicht ist ein eine einen einem einer sich auf dem ich auch wie aber wenn oder zu zum zur im mit für nach bei aus nur schon sie wir ihr kein hatte sind durch hinter über der den');
/** May stand inside a name between two capitalised words. */
const JOINER = words('of the von van de du la le del al el da di der den');
/** A full stop after one of these ends no sentence. */
const SHORTENED = words('mr mrs ms dr st prof capt col gen lt rev hon esq');

/** A capital and small letters, once or in parts: Margot, Bo, O'Brien, T'Pol, McGregor, DeVito, Jean-Luc. Not NPCs, IV, USS.
 * A capital marks each new part, so there is one way to read a word: with it optional, forty letters took minutes. */
const NAME_SHAPE = /^(?:\p{Lu}['’])?(?:\p{Lu}[\p{Ll}\p{M}\p{N}]+)+(?:[-'’](?:\p{Lu}['’])?\p{Lu}?[\p{Ll}\p{M}\p{N}]+(?:\p{Lu}[\p{Ll}\p{M}\p{N}]+)*)*$/u;
const WORD = /\p{L}(?:[\p{L}\p{M}\p{N}]|['’-](?=\p{L}))*/gu;
const POSSESSIVE = /['’]s?$/;
const CONTRACTION = /['’](?:d|ll|ve|re|m|t)$/i;

const small = (word: string): string => word.toLowerCase();
const capital = (word: string): boolean => {
  const c = String.fromCodePoint(word.codePointAt(0)!);
  return c.toLowerCase() !== c && c.toUpperCase() === c;
};
const wordsOf = (text: string): string[] => text.match(WORD) ?? [];
const fold = (name: string): string => small(name.normalize('NFC')).replace(/’/g, '\'').trim();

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
      if (m[0][0] === '.') {
        const last = text.slice(text.lastIndexOf(' ', m.index) + 1, m.index);
        if (SHORTENED.has(small(last)) || (/^\p{Lu}$/u.test(last) && last !== 'I')) continue;
      }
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

/** The small words of "Piet van der Berg" are his, and say nothing of the language. */
const insideName = (tokens: readonly Token[], k: number): boolean => JOINER.has(tokens[k].low)
  && [tokens[k - 1], tokens[k + 1]].every(t => t && (t.capital || JOINER.has(t.low)));

interface Use { own: number; article: number; alone: number }

/** Every name the text uses {@link LEAST_USES} times or more, whoever they are, most used first. */
export function namesUsedIn(story: string): TextName[] {
  if (story.length > LONGEST_TEXT) return [];
  const sentences = sentencesOf(proseOf(story.normalize('NFC')));
  const written = new Set<string>();
  const inside = new Map<string, number>();
  /** "new york": what stands so inside a sentence is whole at the start of one too. */
  const wholes = new Set<string>();
  let within = 0;
  let raised = 0;
  let german = 0;
  let lows = 0;
  for (const s of sentences) {
    s.tokens.forEach((t, k) => {
      if (k > 0) { within++; if (t.capital) raised++; }
      if (!t.capital) { written.add(t.low); lows++; if (GERMAN.has(t.low) && !insideName(s.tokens, k)) german++; return; }
      if (k > 0 && !s.heading && !'"\'“‘('.includes(s.text[t.start - 1])) inside.set(t.low, (inside.get(t.low) ?? 0) + 1);
      const next = s.tokens[k + 1];
      if (k > 0 && next?.capital && PART_OF_NAME.has(t.low)) wholes.add(`${t.low} ${next.low}`);
    });
  }
  if (lows > 0 && german / lows > MOST_GERMAN) return [];
  if (within >= SHARE_FROM && raised / within > MOST_CAPITALS) return [];

  const named = (t: Token): boolean => {
    return NAME_SHAPE.test(t.base) && !COMMON.has(t.low) && !KINDS.has(t.low) && !written.has(t.low)
      && (inside.get(t.low) ?? 0) >= 1 && !CONTRACTION.test(t.base);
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
        else if (JOINER.has(tokens[end + 1].low) && tokens[end + 2] && JOINER.has(tokens[end + 2].low) && tokens[end + 3]?.capital) end += 3;
        else break;
      }
      let first = k;
      while (first <= end && ((COMMON.has(tokens[first].low) && !(first < end && PART_OF_NAME.has(tokens[first].low) && (first > 0 || wholes.has(`${tokens[first].low} ${tokens[first + 1].low}`)))) || !tokens[first].capital)) first++;
      if (first === 0 && end > 0 && written.has(tokens[0].low)) first = 1;
      while (first <= end && !tokens[first].capital) first++;
      k = end + 1;
      if (first > end || end - first >= LONGEST_RUN) continue;
      const run = tokens.slice(first, end + 1);
      const after = text.slice(tokens[end].end);
      if (!run.some(named)) continue;
      const name = text.slice(run[0].start, tokens[end].end).replace(POSSESSIVE, '');
      const u = uses.get(name) ?? { own: 0, article: 0, alone: 0 };
      u.own++;
      if (first > 0 && ARTICLE.has(tokens[first - 1].low)) u.article++;
      const next = after.trimStart();
      if (tokens[end].text !== tokens[end].base || next === '' || '.,;:!?)"”’\u2014\u2013-'.includes(next[0]) || VERB.has(tokens[end + 1]?.text ?? '') || PAST.test(tokens[end + 1]?.text ?? '')) u.alone++;
      uses.set(name, u);
    }
  }

  // A name has to hold by itself. Then a longer form is the shorter one's ("Empress Laseen" for "Laseen"), unless
  // two longer ones share it and are written more: John and Mary Smith are two people, and Smith is neither.
  const holds = (u: Use): boolean => u.own >= 2 && u.article * 3 <= u.own && u.alone >= 2;
  const good = [...uses].filter(([, u]) => holds(u)).map(([name]) => name);
  /** For every piece of a longer name: how many longer ones hold it, and how often those are written. */
  const longer = new Map<string, { names: number; own: number }>();
  for (const name of good) {
    for (const piece of new Set(piecesOf(name))) {
      const l = longer.get(piece) ?? { names: 0, own: 0 };
      l.names++;
      l.own += uses.get(name)!.own;
      longer.set(piece, l);
    }
  }
  const shared = (name: string): boolean => {
    const l = longer.get(name);
    return !!l && l.names > 1 && l.own > uses.get(name)!.own;
  };
  const kept = new Set(good.filter(name => !piecesOf(name).some(p => uses.has(p) && holds(uses.get(p)!) && !shared(p))));
  // How often: wherever it stands, a heading and a shout included, and inside every longer form.
  const count = new Map<string, number>();
  for (const { tokens, text } of sentences) {
    for (let k = 0; k < tokens.length; k++) {
      if (!tokens[k].capital) continue;
      let run = '';
      for (let n = 0; n < LONGEST_RUN && k + n < tokens.length; n++) {
        run += (n ? ' ' : '') + tokens[k + n].base.replace(CONTRACTION, '');
        if (kept.has(run)) count.set(run, (count.get(run) ?? 0) + 1);
        if (tokens[k + n].text !== tokens[k + n].base || text[tokens[k + n].end] !== ' ' || tokens[k + n + 1]?.start !== tokens[k + n].end + 1) break;
      }
    }
  }
  return [...kept].map(name => ({ name, count: count.get(name) ?? 0 })).filter(n => n.count >= LEAST_USES)
    .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}

/** Every shorter run of words inside a name. */
function piecesOf(name: string): string[] {
  const parts = name.split(' ');
  const out: string[] = [];
  for (let n = 1; n < parts.length; n++) for (let i = 0; i + n <= parts.length; i++) out.push(parts.slice(i, i + n).join(' '));
  return out;
}

/** What the world's elements are called: their names whole, and the words in them. */
export interface TakenNames { whole: ReadonlySet<string>; parts: ReadonlySet<string> }

/** `titles` are the names of what is called after somebody (a story, an Event, a Map): taken whole, their words are free. */
export function takenNames(names: Iterable<string>, titles: Iterable<string> = []): TakenNames {
  const whole = new Set<string>();
  const parts = new Set<string>();
  const add = (n: string): string => { const f = fold(n); whole.add(f); whole.add(f.replace(/^the /, '')); return f; };
  for (const n of names) for (const w of wordsOf(add(n))) parts.add(w);
  for (const t of titles) add(t);
  return { whole, parts };
}

/** How a name sent away is kept among a narrative's dismissed suggestions, beside the element ids there. */
export function dismissedNameKey(name: string): string {
  return `name:${fold(name)}`;
}

/** Does no element answer to this name: neither whole, nor piece by piece (a first name whose bearer has a page), nor as its plural (the Harkonnens of Harkonnen; not a short one: Ross is not two of Ros). */
export function isUntaken(name: string, taken: TakenNames): boolean {
  const f = fold(name);
  const has = (n: string): boolean => taken.whole.has(n) || wordsOf(n).every(w => taken.parts.has(w) || JOINER.has(w));
  return !has(f) && !(f.length > 6 && f.endsWith('s') && has(f.slice(0, -1)));
}
