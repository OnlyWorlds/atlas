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
import { namedIn } from './written-of';
import { saveRegistry, storedWorldEntry, updateWorldEntry } from '../registry/registry';

export const FIND_OUT_QUESTION = 'Leave yourself a question for next time';
/** What becomes of it, under the line: without it the line read as a note out of nowhere. */
export const FIND_OUT_WHY = 'When you come back to this world, it stands at the top.';
/** Before it once the line is left with something in it: Enter did what it looks like it did. */
export const FIND_OUT_KEPT = 'Kept.';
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
