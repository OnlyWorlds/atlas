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
 * Named limits. "Changed" is the newest `local_updated_at` of the elements in hand, which notes, charts, styles and the
 * world's name don't move; so the press goes only on the day of the copy itself. Of a world that isn't open nothing is
 * in hand: then an online one says that it is there, and not what of it is only here.
 */
import type { Element, WorldRegistryEntry } from './types';
import { appWords } from './app-words';
import { filesWhereOf } from './browser-worlds';
import { changedHere, keptBeside } from './changed-here';
import { isMemoryWorld } from './memory-world';
import { entryIsViewOnly } from './view-only';

/**
 * `keep`: no copy anywhere. `again`: there is one, from before. `full`: a JSON file holds its elements alone. `copy`: it
 * is online, and something is only here. `online`: its changes wait on the account PIN.
 */
export type KeepAct = 'keep' | 'again' | 'full' | 'copy' | 'online';

export interface WhereKept {
  /** The words, a folder's name apart, which ends its line: it gives way with dots where that is short. */
  said: Array<string | { folder: string }>;
  press: { act: KeepAct; label: string } | null;
}

export interface WhereKeptInput {
  entry: WorldRegistryEntry | undefined;
  /** Linked, and its changes stay here until the account PIN, or a seat's secret, is given (`waitsOnPin`). */
  waits: boolean;
  /** That one is a seat: its secret is asked for nowhere, so a copy is what can be done. */
  seat?: boolean;
  /** What is in it; null for a world that isn't open. */
  elements: readonly Element[] | null;
  now: number;
}

/** May the line stand over this world at all? Not over somebody else's, one read from memory, the tour's, or one the browser has cleared. */
export function saysWhere(entry: WorldRegistryEntry | undefined): entry is WorldRegistryEntry {
  return !!entry && entry.demo !== true && !entry.cleared_at && !isMemoryWorld(entry) && !entryIsViewOnly(entry);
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

export function whereKept({ entry, waits, seat = false, elements, now }: WhereKeptInput): WhereKept | null {
  if (!saysWhere(entry)) return null;
  const linked = entry.state === 'api-linked' && !!entry.api;
  const inFolder = filesWhereOf(entry) === 'folder';
  const folder = { folder: entry.folder?.folder_name || entry.name };
  const changed = linked && waits && elements !== null && changedHere(elements);
  const online = { act: 'online', label: 'Put them online' } as const;
  if (inFolder) {
    if (changed) return { said: ['Your changes are only in your folder ', folder], press: seat ? null : online };
    return { said: [linked ? 'On onlyworlds.com, and in your folder ' : 'In your folder ', folder], press: null };
  }
  const savedAt = Date.parse(entry.kept_download_at ?? '');
  const saved = Number.isFinite(savedAt) ? `you saved a copy ${onDay(savedAt, now)}.` : null;
  const fresh = saved !== null && dayOf(savedAt) === dayOf(now) && !(elements && newestChangeAt(elements) > savedAt);
  const again = fresh ? null : { act: 'again', label: 'Save a new one' } as const;
  if (changed && !(seat && fresh)) {
    return {
      said: [import.meta.env.VITE_ATLAS_SHELL ? appWords('where.changesInside') : 'Your changes are only in this browser.'],
      press: seat ? { act: 'copy', label: 'Save a copy' } : online,
    };
  }
  if (linked) {
    if (!changed && !keptBeside(entry, elements ?? [])) return { said: ['On onlyworlds.com.'], press: null };
    if (saved) return { said: [`On onlyworlds.com, and ${saved}`], press: again };
    return { said: ['On onlyworlds.com, but part of it is only here.'], press: { act: 'copy', label: 'Save a copy' } };
  }
  if (saved) return { said: [`Y${saved.slice(1)}`], press: again };
  if (entry.kept_export_at) return { said: ['Your JSON file has only part of it.'], press: { act: 'full', label: 'Save a full copy' } };
  return { said: [import.meta.env.VITE_ATLAS_SHELL ? appWords('where.onlyInside') : 'Only in this browser.'], press: { act: 'keep', label: 'Keep it safe' } };
}
