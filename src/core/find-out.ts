/**
 * "What would you like to find out next?" (Atlas 1.174.0, DESIGN_HOME "The second evening"): one line somebody leaves at
 * the foot of Home, which stands under the world's name the next time they open it. The rules and the record;
 * `middle/home-find-out.ts` draws it.
 *
 * It is kept on the world's entry in this browser's registry (`find_out`) and nowhere else. A game master writes "Did
 * the priest do it?" there and then hands the world to the players, so it is never in `WORLD_PREF_KEYS`, the folder, an
 * export, a copy, a published page or anything sent to onlyworlds.com (`tests/unit/find-out-kept.test.ts`).
 */
import type { Element, WorldRegistryEntry, WorldsRegistry } from './types';
import { getState, patchSlice } from './state';
import { isHiddenMark } from './hidden-mark';
import { mayAdd, mayChange } from './may-change';
import { countedElements } from './strand-journey';
import { namedIn, OPENS_A_QUESTION } from './written-of';
import { saveRegistry, storedWorldEntry, updateWorldEntry } from '../registry/registry';

export const FIND_OUT_QUESTION = 'Leave yourself a question for next time';
/** What becomes of it, under the line: without it the line read as a note out of nowhere. */
export const FIND_OUT_WHY = 'When you come back to this world, it stands at the top.';
/** In its place once the line is written down, which is while it is typed: there is no button to press. Shorter, so the line never moves under a hand. */
export const FIND_OUT_KEPT = 'Kept. It stands at the top when you come back.';
/** What an empty line shows, and nobody's answer: it goes at the first letter. */
export const FIND_OUT_EXAMPLE = 'Who is the stranger at the inn?';
export const FIND_OUT_MAX = 200;
/** At most this many names under the line. */
export const FIND_OUT_NAMES = 3;
const WEEK_MS = 7 * 86_400_000;

/** The line, and when it was written. */
export interface FindOut { text: string; at: string }

/** One line of at most 200 characters, never half of one that takes two. */
export function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= FIND_OUT_MAX) return line;
  return line.slice(0, /[\uD800-\uDBFF]/.test(line[FIND_OUT_MAX - 1]) ? FIND_OUT_MAX - 1 : FIND_OUT_MAX).trimEnd();
}

/** The line an entry holds; null for none, and for anything that is no line. */
export function findOutOf(entry: Pick<WorldRegistryEntry, 'find_out'> | undefined): FindOut | null {
  const r = entry?.find_out as unknown;
  if (!r || typeof r !== 'object') return null;
  const { text, at } = r as { text?: unknown; at?: unknown };
  const line = typeof text === 'string' ? oneLine(text) : '';
  return line === '' ? null : { text: line, at: typeof at === 'string' ? at : '' };
}

/** Does the browser hold this very line for the world? What could not be stored is not kept. */
export const isStored = (worldId: string, line: FindOut | null): boolean => line !== null && findOutOf(storedWorldEntry(worldId))?.text === line.text;

/** An answer and the question it belongs to; `at`, when it was begun, tells it from the others. */
export interface Found { asked: string; text: string; at: string }

/** The answers an entry holds, the oldest first; what is none is left out. */
export function foundOf(entry: Pick<WorldRegistryEntry, 'found_out'> | undefined): Found[] {
  const r = entry?.found_out as unknown;
  if (!Array.isArray(r)) return [];
  const times = new Set<string>();
  return r.flatMap((f: unknown, n: number) => {
    const { asked, text, at } = (f ?? {}) as { asked?: unknown; text?: unknown; at?: unknown };
    const line = typeof text === 'string' ? oneLine(text) : '';
    if (line === '' || typeof at !== 'string') return [];
    // `at` tells them apart, so two of one time are given one each.
    const own = times.has(at) ? `${at}#${n}` : at;
    times.add(own);
    return [{ asked: typeof asked === 'string' ? oneLine(asked) : '', text: line, at: own }];
  });
}

/** A world this may stand in: one this person may write in, and neither the tour's nor the demo. */
export function mayFindOut(entry: WorldRegistryEntry | undefined, now: { touring: boolean; demo: boolean }): boolean {
  return !!entry && !now.touring && !now.demo && entry.demo !== true && !entry.cleared_at && mayAdd(entry);
}

/** Does the world hold an element this person made? In a world of several people, one of their own. */
export function hasTheirOwn(entry: WorldRegistryEntry | undefined, all: readonly Element[], kept: (id: string) => boolean): boolean {
  return countedElements(all, kept).some(el => mayChange(entry, el));
}

/**
 * Whom and what the line names, the longest name first, at most three. Names are told apart as "Already mentioned" does
 * it (`namedIn`). What is hidden, kept here alone or only known of is no answer, though a name of its own still isn't
 * somebody else's.
 */
export function findOutNames(text: string, all: readonly Element[], kept: (id: string) => boolean): Element[] {
  const named = namedIn(text, all);
  if (named.length === 0) return [];
  const counted = new Set(countedElements(all, kept).map(el => el.id));
  return named.filter(n => counted.has(n.el.id) && !isHiddenMark(n.el))
    .sort((a, b) => b.length - a.length)
    .slice(0, FIND_OUT_NAMES)
    .map(n => n.el);
}

/** Words a name of two or more begins with that are nobody's first name. */
const NO_FIRST_NAME = /^(?:the|a|an|old|young|big|little|long|black|white|red|good|sir|lady|lord|dame|captain|king|queen|prince|princess|father|mother|brother|sister|uncle|aunt|saint|st|dr|mr|mrs|miss|ms)$/iu;

const IN_A_WORD = /[\p{L}\p{M}\p{N}]/u;
/** Does the text have this name as a word of its own ("Aagje's" has Aagje, "Jean-Luc" has no Jean)? */
function hasWord(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
    const [before, after, next] = [text[at - 1] ?? '', text[at + name.length] ?? '', text[at + name.length + 1] ?? ''];
    if (!IN_A_WORD.test(before) && before !== '-' && !IN_A_WORD.test(after) && !(after === '-' && IN_A_WORD.test(next))) return true;
  }
  return false;
}

/**
 * Characters called by their first name alone ("Aagje's own brother" says it is about Aagje Dorn), where one Character
 * alone bears it, those nobody is offered counted too. In an answer that is enough to offer their page: nothing is
 * linked by it. A name that is also how a question begins ("Will", "May") is a word here.
 */
export function firstNamesIn(text: string, all: readonly Element[], kept: (id: string) => boolean): Element[] {
  const by = new Map<string, Element | null>();
  for (const el of all) {
    if (el.type !== 'character' || typeof el.name !== 'string') continue;
    const words = el.name.trim().split(/\s+/);
    if (words.length < 2 || words[0].length < 3 || NO_FIRST_NAME.test(words[0]) || OPENS_A_QUESTION.test(words[0])) continue;
    by.set(words[0], by.has(words[0]) ? null : el);
  }
  // A name of one word is that one's own, whoever else begins with it.
  for (const el of all) if (typeof el.name === 'string') by.delete(el.name.trim());
  const counted = new Set(countedElements(all, kept).map(el => el.id));
  return [...by].flatMap(([name, el]) => (el && counted.has(el.id) && !isHiddenMark(el) && hasWord(text, name) ? [el] : []));
}

/** Whom and what an answer is about, its question read with it: whole names first, then first names; at most three. */
export function foundNames(found: Found, all: readonly Element[], kept: (id: string) => boolean): Element[] {
  const text = `${found.asked}\n${found.text}`;
  return [...new Set([...findOutNames(text, all, kept), ...firstNamesIn(text, all, kept)])].slice(0, FIND_OUT_NAMES);
}

/** What a screen reader says before the line: whose it is and from when, and after seven days no longer when. */
export function leftHere(at: string, now: number): string {
  const then = Date.parse(at);
  const gone = now - then;
  if (!Number.isFinite(then) || gone < 0 || gone >= WEEK_MS) return 'You left this here';
  return `You left this here on ${new Date(then).toLocaleDateString('en', { weekday: 'long' })}`;
}

/**
 * Write the line, or with no text put it away. Of two tabs the newest text counts, so one typed before what is stored is
 * left. A world another tab has forgotten meanwhile is not brought back. `wrote`: told the registry before and after,
 * before anybody else hears of it.
 */
export function writeFindOut(worldId: string, text: string, at: string, wrote?: (was: WorldsRegistry, is: WorldsRegistry) => void): void {
  const reg = getState().registry;
  const entry = reg.worlds.find(w => w.id === worldId);
  const stored = storedWorldEntry(worldId);
  if (!entry || !stored) return;
  const line = oneLine(text);
  const there = findOutOf(stored);
  // A time still to come was written by a clock that was wrong: it is not the newest.
  const when = there ? Date.parse(there.at) : NaN;
  if (when > Date.parse(at) && when <= Date.now()) return;
  if (line === (there?.text ?? '') && line === (findOutOf(entry)?.text ?? '')) return;
  const next = updateWorldEntry(reg, worldId, { find_out: line === '' ? undefined : { text: line, at } });
  saveRegistry(next);
  wrote?.(reg, next);
  patchSlice('registry', next);
}

/**
 * Write an answer, or with no text take it away: it was put somewhere, or emptied. `at` says which. Read from what is
 * stored, so of two tabs neither takes an answer from the other.
 */
export function writeFound(worldId: string, asked: string, text: string, at: string, wrote?: (was: WorldsRegistry, is: WorldsRegistry) => void): void {
  const reg = getState().registry;
  const stored = storedWorldEntry(worldId);
  if (!stored || !reg.worlds.some(w => w.id === worldId)) return;
  const line = oneLine(text);
  const there = foundOf(stored);
  const was = there.find(f => f.at === at);
  if (line === (was?.text ?? '')) return;
  const mine: Found = { asked: oneLine(asked), text: line, at };
  const next = line === '' ? there.filter(f => f.at !== at) : was ? there.map(f => (f.at === at ? mine : f)) : [...there, mine];
  const is = updateWorldEntry(reg, worldId, { found_out: next.length ? next : undefined });
  saveRegistry(is);
  wrote?.(reg, is);
  patchSlice('registry', is);
}
