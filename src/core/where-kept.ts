/**
 * Where a world is kept, in one line, and what would keep it (1.187.0): under its name on Home and under each name in
 * the list of worlds, the same words in both. Pure.
 *
 * A stranger with a village to lose looked for a way to keep it on two evenings and found none: what said all of it
 * stood at the foot of Home. So the line stands where one looks, from the first thing made on.
 *
 * It says what was done, with its day, and never that all is well: whether a file is still there nobody can see. Once
 * there is a copy, "Only in this browser" is gone for good, and "Save a new one" stands there instead.
 *
 * "On onlyworlds.com" is said only where nothing holds its changes back: with the PIN missing, sync paused, offline or
 * refused, what was changed is only here, and that is what the line says.
 *
 * Named limits. "Changed" is the newest `local_updated_at` of the elements in hand, which notes, charts, styles and the
 * world's name don't move; so the press goes only on the day of the copy itself. Saved charts beside an online world
 * aren't counted. Of a world that isn't open nothing is in hand: one that is online says that it is there, and not what
 * of it is only here; one whose changes may be held back says nothing of it; and an empty one has the line.
 */
import type { Element, WorldRegistryEntry } from './types';
import { appWords } from './app-words';
import { filesWhereOf } from './browser-worlds';
import { changedHere, keptBeside } from './changed-here';
import { isMemoryWorld } from './memory-world';
import { DEMO_WORLD_ID } from './moppetopia';
import { entryIsViewOnly } from './view-only';

/**
 * `keep`: no copy anywhere. `again`: there is one, from before. `full`: a JSON file holds its elements alone. `copy`: it
 * is online, and something is only here. `unsent`: it is online, and its changes aren't. `online`: those wait on the
 * account PIN, which the press asks for.
 */
export type KeepAct = 'keep' | 'again' | 'full' | 'copy' | 'unsent' | 'online';

export interface WhereKept {
  /** The words, a folder's name apart, which ends its line: it gives way with dots where that is short. */
  said: Array<string | { folder: string }>;
  press: { act: KeepAct; label: string } | null;
}

export interface WhereKeptInput {
  entry: WorldRegistryEntry | undefined;
  /** Linked, and its changes don't go up now: what stops them. `pin`: the account PIN isn't given, and can be asked for. */
  held: 'pin' | 'other' | null;
  /** Something of it was refused there, or waits on an answer: that part is only here. */
  refused?: boolean;
  /** What is in it; null for a world that isn't open. */
  elements: readonly Element[] | null;
  now: number;
}

/** May the line stand over this world at all? Not over somebody else's, one read from memory, the tour's, the demo world, or one the browser has cleared. */
export function saysWhere(entry: WorldRegistryEntry | undefined): entry is WorldRegistryEntry {
  return !!entry && entry.demo !== true && entry.folder?.handle_key !== `world-${DEMO_WORLD_ID}` && !entry.cleared_at && !isMemoryWorld(entry) && !entryIsViewOnly(entry);
}

export function newestChangeAt(elements: readonly Element[]): number {
  let max = 0;
  for (const el of elements) {
    const t = Date.parse(String((el as { local_updated_at?: unknown }).local_updated_at ?? ''));
    if (Number.isFinite(t) && t > max) max = t;
  }
  return max;
}

const dayOf = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** "today", "yesterday", "on 2 January", and with its year where that is another one. */
export function onDay(at: number, now: number): string {
  if (dayOf(at) === dayOf(now)) return 'today';
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (dayOf(at) === dayOf(before.getTime())) return 'yesterday';
  const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' as const };
  return `on ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year })}`;
}

export function whereKept({ entry, held, refused = false, elements, now }: WhereKeptInput): WhereKept | null {
  if (!saysWhere(entry)) return null;
  const linked = entry.state === 'api-linked' && !!entry.api;
  const folder = { folder: entry.folder?.folder_name || entry.name };
  /** Of a world that isn't open: whether anything waits nobody knows, so the line leaves onlyworlds.com out. */
  const unknown = linked && held !== null && elements === null;
  const unsent = linked && held !== null && elements !== null && changedHere(elements);
  const online = { act: 'online', label: 'Put them online' } as const;
  if (filesWhereOf(entry) === 'folder') {
    if (unsent) return { said: ['Your changes are only in your folder ', folder], press: held === 'pin' ? online : null };
    return { said: [linked && !unknown ? 'On onlyworlds.com, and in your folder ' : 'In your folder ', folder], press: null };
  }
  if (unknown) return null;
  const savedAt = Date.parse(entry.kept_download_at ?? '');
  const saved = Number.isFinite(savedAt) ? `you saved a copy ${onDay(savedAt, now)}${entry.kept_download_part ? ', without its private records' : ''}.` : null;
  const after = saved !== null && elements !== null && newestChangeAt(elements) > savedAt;
  const again = saved !== null && !after && dayOf(savedAt) === dayOf(now) ? null : { act: 'again', label: 'Save a new one' } as const;
  const start = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
  if (unsent) {
    if (saved && !after) return { said: [`Your changes aren't online. ${start(saved)}`], press: held === 'pin' ? online : again };
    return {
      said: [import.meta.env.VITE_ATLAS_SHELL ? appWords('where.changesInside') : 'Your changes are only in this browser.'],
      press: held === 'pin' ? online : { act: 'unsent', label: 'Save a copy' },
    };
  }
  if (linked) {
    if (!refused && !keptBeside(entry, elements ?? [])) return { said: ['On onlyworlds.com.'], press: null };
    if (saved) return { said: [`On onlyworlds.com, and ${saved}`], press: again };
    return { said: ['On onlyworlds.com, but part of it is only here.'], press: { act: 'copy', label: 'Save a copy' } };
  }
  if (saved) return { said: [start(saved)], press: again };
  if (entry.kept_export_at) return { said: ['Your JSON file has only part of it.'], press: { act: 'full', label: 'Save a full copy' } };
  return { said: [import.meta.env.VITE_ATLAS_SHELL ? appWords('where.onlyInside') : 'Only in this browser.'], press: { act: 'keep', label: 'Keep it safe' } };
}
